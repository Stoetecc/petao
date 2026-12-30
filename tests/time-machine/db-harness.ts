import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { runMigrations } from '../../src/server/db/migrate.js';
import * as schema from '../../src/server/db/schema.js';
import { loadDailyCheckinRows } from '../../src/server/services/checkins.js';
import {
  classifyWorkoutActivity,
  computeEstimated1Rm,
  FitnessService,
} from '../../src/server/services/fitness.js';
import { FitnessBannerService } from '../../src/server/services/fitness-banner.js';
import { SettingsService } from '../../src/server/services/settings.js';
import { loadConfig } from '../../src/server/config.js';
import { parseLocalDateTimeIsoToUnixInTz } from '../../src/server/utils/time.js';
import type {
  BodyMetricRow,
  HealthDailyRow,
  WorkoutLogRow,
  WorkoutSetRow,
} from '../../src/server/services/analytics/health-features.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../src/shared/types.js';
import type {
  ExerciseSeedDef,
  PlantConfig,
  RoutineSeedDef,
  SimulatedDayObservation,
  SimulatedWorkoutRecord,
} from './types.js';

export const DEFAULT_EXERCISE_CATALOG: readonly ExerciseSeedDef[] = [
  {
    slug: 'bench_barbell',
    name: 'Press banca con barra',
    muscleGroup: 'chest',
    secondaryMuscles: ['triceps', 'shoulders'],
    primarySubgroups: ['chest_mid'],
    secondarySubgroups: ['triceps_lateral_medial', 'shoulders_front'],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 95,
  },
  {
    slug: 'incline_dumbbell_press',
    name: 'Press inclinado con mancuernas',
    muscleGroup: 'chest',
    secondaryMuscles: ['shoulders', 'triceps'],
    primarySubgroups: ['chest_upper'],
    secondarySubgroups: ['shoulders_front', 'triceps_lateral_medial'],
    equipment: 'dumbbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 34,
  },
  {
    slug: 'overhead_press',
    name: 'Press militar con barra',
    muscleGroup: 'shoulders',
    secondaryMuscles: ['triceps'],
    primarySubgroups: ['shoulders_front'],
    secondarySubgroups: ['triceps_long'],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 60,
  },
  {
    slug: 'lateral_raise',
    name: 'Elevaciones laterales',
    muscleGroup: 'shoulders',
    secondaryMuscles: [],
    primarySubgroups: ['shoulders_side'],
    secondarySubgroups: [],
    equipment: 'dumbbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 15,
  },
  {
    slug: 'assisted_dip',
    name: 'Fondos asistidos',
    muscleGroup: 'triceps',
    secondaryMuscles: ['chest', 'shoulders'],
    primarySubgroups: ['triceps_lateral_medial'],
    secondarySubgroups: ['chest_lower'],
    equipment: 'machine',
    loadMode: 'assisted',
    loadUnit: 'kg',
    baseTrue1RmKg: 95,
  },
  {
    slug: 'barbell_row',
    name: 'Remo con barra',
    muscleGroup: 'back',
    secondaryMuscles: ['biceps', 'forearms'],
    primarySubgroups: ['back_upper', 'back_lats'],
    secondarySubgroups: ['biceps_long', 'forearms_flexors'],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 90,
  },
  {
    slug: 'pull_up',
    name: 'Dominadas',
    muscleGroup: 'back',
    secondaryMuscles: ['biceps', 'forearms'],
    primarySubgroups: ['back_lats'],
    secondarySubgroups: ['biceps_long', 'forearms_flexors'],
    equipment: 'bodyweight',
    loadMode: 'bodyweight',
    loadUnit: 'reps',
    baseTrue1RmKg: 100,
    baseBodyweightReps: 10,
  },
  {
    slug: 'cable_face_pull',
    name: 'Face pull en polea',
    muscleGroup: 'shoulders',
    secondaryMuscles: ['back'],
    primarySubgroups: ['shoulders_rear'],
    secondarySubgroups: ['back_traps'],
    equipment: 'cable',
    loadMode: 'custom_number',
    loadUnit: 'placas',
    baseTrue1RmKg: 55,
  },
  {
    slug: 'dumbbell_curl',
    name: 'Curl de bíceps con mancuernas',
    muscleGroup: 'biceps',
    secondaryMuscles: ['forearms'],
    primarySubgroups: ['biceps_short'],
    secondarySubgroups: ['forearms_flexors'],
    equipment: 'dumbbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 18,
  },
  {
    slug: 'back_squat',
    name: 'Sentadilla trasera',
    muscleGroup: 'quads',
    secondaryMuscles: ['glutes', 'hamstrings', 'core'],
    primarySubgroups: ['quads_vasti'],
    secondarySubgroups: ['glutes_max', 'hip_adductors'],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 130,
  },
  {
    slug: 'romanian_deadlift',
    name: 'Peso muerto rumano',
    muscleGroup: 'hamstrings',
    secondaryMuscles: ['glutes', 'back'],
    primarySubgroups: ['hamstrings_hinge'],
    secondarySubgroups: ['glutes_max', 'back_erectors'],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 120,
  },
  {
    slug: 'standing_calf_raise',
    name: 'Elevación de gemelos',
    muscleGroup: 'calves',
    secondaryMuscles: [],
    primarySubgroups: ['calves_gastrocnemius'],
    secondarySubgroups: [],
    equipment: 'machine',
    loadMode: 'weight',
    loadUnit: 'kg',
    baseTrue1RmKg: 85,
  },
];

export const DEFAULT_ROUTINES: readonly RoutineSeedDef[] = [
  {
    slug: 'push',
    name: 'Empuje',
    color: '#f97316',
    items: [
      { exerciseSlug: 'bench_barbell', targetSets: 3, targetRepsMin: 6, targetRepsMax: 10 },
      { exerciseSlug: 'incline_dumbbell_press', targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 },
      { exerciseSlug: 'overhead_press', targetSets: 3, targetRepsMin: 6, targetRepsMax: 10 },
      { exerciseSlug: 'lateral_raise', targetSets: 3, targetRepsMin: 12, targetRepsMax: 15 },
      { exerciseSlug: 'assisted_dip', targetSets: 2, targetRepsMin: 8, targetRepsMax: 12 },
    ],
  },
  {
    slug: 'pull',
    name: 'Tirón',
    color: '#0ea5e9',
    items: [
      { exerciseSlug: 'barbell_row', targetSets: 3, targetRepsMin: 6, targetRepsMax: 10 },
      { exerciseSlug: 'pull_up', targetSets: 3, targetRepsMin: 6, targetRepsMax: 12 },
      { exerciseSlug: 'cable_face_pull', targetSets: 3, targetRepsMin: 12, targetRepsMax: 16 },
      { exerciseSlug: 'dumbbell_curl', targetSets: 3, targetRepsMin: 10, targetRepsMax: 14 },
    ],
  },
  {
    slug: 'legs',
    name: 'Pierna',
    color: '#10b981',
    items: [
      { exerciseSlug: 'back_squat', targetSets: 3, targetRepsMin: 6, targetRepsMax: 10 },
      { exerciseSlug: 'romanian_deadlift', targetSets: 3, targetRepsMin: 8, targetRepsMax: 12 },
      { exerciseSlug: 'standing_calf_raise', targetSets: 3, targetRepsMin: 12, targetRepsMax: 16 },
    ],
  },
];

export interface TimeMachineDbContext {
  sqlite: Database.Database;
  db: ReturnType<typeof drizzle<typeof schema>>;
  settings: SettingsService;
  fitness: FitnessService;
  banner: FitnessBannerService;
  exerciseIdBySlug: Map<string, number>;
  exerciseBySlug: Map<string, ExerciseSeedDef>;
  routineIdBySlug: Map<string, number>;
  routines: RoutineSeedDef[];
  bestE1RmByExerciseKey: Map<string, number>;
  bestClimbScore: number;
  close: () => void;
}

export function createTimeMachineDb(
  plantConfig: PlantConfig,
  dbPath = ':memory:'
): TimeMachineDbContext {
  const sqlite = new Database(dbPath);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  runMigrations(sqlite);
  const db = drizzle(sqlite, { schema });

  const ts =
    parseLocalDateTimeIsoToUnixInTz(`${plantConfig.startDateIso}T08:00:00`, plantConfig.timeZone) ??
    1_767_225_600;

  const setSetting = (key: string, value: string) => {
    sqlite
      .prepare(
        `INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`
      )
      .run(key, value, ts);
  };

  setSetting('health.module_enabled', plantConfig.enableHealthModule ? 'true' : 'false');
  setSetting('profile.sex', plantConfig.sex);
  setSetting('profile.height_cm', String(plantConfig.heightCm));
  setSetting('profile.birth_date', plantConfig.birthDateIso);
  if (plantConfig.goalWeightKg != null) {
    setSetting('goals.weight_kg', String(plantConfig.goalWeightKg));
  }
  setSetting('goals.sleep_minutes', String(plantConfig.sleepGoalMinutes));
  setSetting('fitness.weekly_workout_goal', String(plantConfig.weeklyWorkoutGoal ?? 4));
  setSetting('fitness.routine_recommendation_mode', 'smart');
  setSetting('ui.locale', 'es');

  const exerciseIdBySlug = new Map<string, number>();
  const exerciseBySlug = new Map<string, ExerciseSeedDef>();

  for (const ex of DEFAULT_EXERCISE_CATALOG) {
    const norm = ex.name
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim();
    const res = sqlite
      .prepare(
        `INSERT INTO fitness_exercises
           (name, norm_name, muscle_group, secondary_muscles_json, primary_subgroups_json,
            secondary_subgroups_json, equipment, load_mode, load_unit, load_options_json,
            archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
      )
      .run(
        ex.name,
        norm,
        ex.muscleGroup,
        JSON.stringify(ex.secondaryMuscles),
        JSON.stringify(ex.primarySubgroups),
        JSON.stringify(ex.secondarySubgroups),
        ex.equipment,
        ex.loadMode,
        ex.loadUnit,
        ex.loadOptions ? JSON.stringify(ex.loadOptions) : null,
        ts,
        ts
      );
    exerciseIdBySlug.set(ex.slug, Number(res.lastInsertRowid));
    exerciseBySlug.set(ex.slug, ex);
  }

  const routineIdBySlug = new Map<string, number>();
  const routines = [...DEFAULT_ROUTINES];

  for (let i = 0; i < routines.length; i += 1) {
    const rt = routines[i]!;
    const res = sqlite
      .prepare(
        `INSERT INTO fitness_routines (name, description, color, sort_order, archived, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, ?, ?)`
      )
      .run(rt.name, `Rutina ${rt.name} (Time-Machine)`, rt.color, i, ts, ts);
    const rtId = Number(res.lastInsertRowid);
    routineIdBySlug.set(rt.slug, rtId);

    for (let j = 0; j < rt.items.length; j += 1) {
      const it = rt.items[j]!;
      const exId = exerciseIdBySlug.get(it.exerciseSlug)!;
      sqlite
        .prepare(
          `INSERT INTO fitness_routine_items
             (routine_id, exercise_id, sort_order, target_sets, target_reps_min, target_reps_max)
           VALUES (?, ?, ?, ?, ?, ?)`
        )
        .run(rtId, exId, j, it.targetSets, it.targetRepsMin, it.targetRepsMax);
    }
  }

  const config = loadConfig({
    dbPath,
    timeZone: plantConfig.timeZone,
    dataDir: dbPath === ':memory:' ? './data' : undefined,
  });
  const settings = new SettingsService(db, config);
  const fitness = new FitnessService(db, sqlite, plantConfig.timeZone);
  const banner = new FitnessBannerService(sqlite, settings, fitness, plantConfig.timeZone);

  return {
    sqlite,
    db,
    settings,
    fitness,
    banner,
    exerciseIdBySlug,
    exerciseBySlug,
    routineIdBySlug,
    routines,
    bestE1RmByExerciseKey: new Map(),
    bestClimbScore: 0,
    close: () => sqlite.close(),
  };
}

export function insertMorningObservations(
  ctx: TimeMachineDbContext,
  obs: SimulatedDayObservation,
  nowEpochSec: number
): void {
  if (obs.healthLog) {
    const h = obs.healthLog;
    ctx.sqlite
      .prepare(
        `INSERT INTO health_daily_logs
           (date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
            active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
            sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
            resting_hr_bpm, hrv_ms, spo2_avg_pct, respiratory_rate_brpm,
            skin_temp_deviation_c, source, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'google_health', ?)
         ON CONFLICT(date_iso) DO UPDATE SET
           steps = excluded.steps, hrv_ms = excluded.hrv_ms, resting_hr_bpm = excluded.resting_hr_bpm,
           sleep_minutes = excluded.sleep_minutes, updated_at = excluded.updated_at`
      )
      .run(
        obs.dateIso,
        h.steps,
        h.distanceMeters,
        h.activeCaloriesKcal,
        h.totalCaloriesKcal,
        h.activeMinutes,
        h.sleepMinutes,
        h.sleepDeepMinutes,
        h.sleepRemMinutes,
        h.sleepLightMinutes,
        h.sleepAwakeMinutes,
        h.sleepStartAt,
        h.sleepEndAt,
        h.restingHrBpm,
        h.hrvMs,
        h.spo2AvgPct,
        h.respiratoryRateBrpm,
        h.skinTempDeviationC,
        nowEpochSec
      );
  }

  if (obs.bodyMetric) {
    const b = obs.bodyMetric;
    ctx.sqlite
      .prepare(
        `INSERT INTO body_metrics
           (date_iso, measured_at, source, weight_kg, body_fat_pct, muscle_mass_kg,
            waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(date_iso, source) DO UPDATE SET
           weight_kg = excluded.weight_kg, body_fat_pct = excluded.body_fat_pct,
           updated_at = excluded.updated_at`
      )
      .run(
        obs.dateIso,
        nowEpochSec,
        b.source,
        b.weightKg,
        b.bodyFatPct,
        b.muscleMassKg,
        b.waistCm,
        b.chestCm,
        b.hipCm,
        b.armCm,
        b.thighCm,
        nowEpochSec
      );
  }

  if (obs.checkin) {
    const c = obs.checkin;
    ctx.sqlite
      .prepare(
        `INSERT INTO daily_checkins
           (date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(date_iso) DO UPDATE SET
           energy_score = excluded.energy_score, stress_score = excluded.stress_score,
           tags_json = excluded.tags_json, discomforts_json = excluded.discomforts_json,
           updated_at = excluded.updated_at`
      )
      .run(
        obs.dateIso,
        c.energyScore,
        c.stressScore,
        JSON.stringify(c.tags),
        JSON.stringify(c.discomforts),
        c.notes,
        nowEpochSec,
        nowEpochSec
      );
  }
}

export function insertExecutedWorkout(
  ctx: TimeMachineDbContext,
  w: SimulatedWorkoutRecord
): number {
  const routineId = w.routineSlug ? (ctx.routineIdBySlug.get(w.routineSlug) ?? null) : null;
  const res = ctx.sqlite
    .prepare(
      `INSERT INTO fitness_workouts
         (routine_id, name, date_iso, started_at, finished_at, duration_minutes,
          perceived_difficulty, pre_workout, source, exercise_type, calories_kcal,
          avg_hr_bpm, distance_meters, elevation_gain_meters, steps, has_gps,
          created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      routineId,
      w.name,
      w.dateIso,
      w.startedAt,
      w.finishedAt,
      w.durationMinutes,
      w.perceivedDifficulty,
      w.preWorkout ? 1 : 0,
      w.source,
      w.exerciseType,
      w.caloriesKcal,
      w.avgHrBpm,
      w.distanceMeters,
      w.elevationGainMeters,
      w.steps,
      w.distanceMeters != null && w.distanceMeters > 0 ? 1 : 0,
      w.finishedAt,
      w.finishedAt
    );
  const workoutId = Number(res.lastInsertRowid);

  for (const s of w.sets) {
    const exId = ctx.exerciseIdBySlug.get(s.exerciseSlug);
    if (!exId) continue;
    const score = s.weightKg > 0 ? computeEstimated1Rm(s.weightKg, s.reps) : s.reps;
    const key = `${exId}:${s.equipment ?? 'none'}`;
    const prevBest = ctx.bestE1RmByExerciseKey.get(key) ?? 0;
    const isPr = s.isCompleted && score > prevBest && prevBest > 0 ? 1 : 0;
    if (s.isCompleted && score > prevBest) {
      ctx.bestE1RmByExerciseKey.set(key, score);
    }

    ctx.sqlite
      .prepare(
        `INSERT INTO fitness_workout_sets
           (workout_id, exercise_id, equipment, set_number, set_type, weight_kg, load_label,
            reps, rir, is_completed, is_pr, completed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        workoutId,
        exId,
        s.equipment,
        s.setNumber,
        s.setType,
        s.weightKg,
        s.loadLabel,
        s.reps,
        s.reportedRir,
        s.isCompleted ? 1 : 0,
        isPr,
        w.finishedAt,
        w.finishedAt
      );
  }

  for (const r of w.climbingRoutes) {
    const isPr = r.isCompleted && r.gradeScore > ctx.bestClimbScore && ctx.bestClimbScore > 0 ? 1 : 0;
    if (r.isCompleted && r.gradeScore > ctx.bestClimbScore) {
      ctx.bestClimbScore = r.gradeScore;
    }
    ctx.sqlite
      .prepare(
        `INSERT INTO fitness_climbing_routes
           (workout_id, route_number, colors_json, manual_grade, grade_score, attempts,
            is_completed, is_pr, completed_at, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        workoutId,
        r.routeNumber,
        JSON.stringify(r.colors),
        r.manualGrade,
        r.gradeScore,
        r.attempts,
        r.isCompleted ? 1 : 0,
        isPr,
        w.finishedAt,
        w.finishedAt
      );
  }

  return workoutId;
}

export function loadControllerDatasetUpTo(
  ctx: TimeMachineDbContext,
  todayIso: string
): {
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins: ReturnType<typeof loadDailyCheckinRows>;
  exercises: FitnessExerciseDTO[];
  routines: FitnessRoutineDTO[];
} {
  const dailyRows = ctx.sqlite
    .prepare(
      `SELECT date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
              active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
              sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
              resting_hr_bpm, hrv_ms, spo2_avg_pct, respiratory_rate_brpm,
              skin_temp_deviation_c
       FROM health_daily_logs
       WHERE date_iso <= ?
       ORDER BY date_iso ASC`
    )
    .all(todayIso) as Array<Record<string, unknown>>;

  const dailyLogs: HealthDailyRow[] = dailyRows.map((r) => ({
    dateIso: r.date_iso as string,
    steps: (r.steps as number | null) ?? null,
    distanceMeters: (r.distance_meters as number | null) ?? null,
    activeCaloriesKcal: (r.active_calories_kcal as number | null) ?? null,
    totalCaloriesKcal: (r.total_calories_kcal as number | null) ?? null,
    activeMinutes: (r.active_minutes as number | null) ?? null,
    sleepMinutes: (r.sleep_minutes as number | null) ?? null,
    sleepDeepMinutes: (r.sleep_deep_minutes as number | null) ?? null,
    sleepRemMinutes: (r.sleep_rem_minutes as number | null) ?? null,
    sleepLightMinutes: (r.sleep_light_minutes as number | null) ?? null,
    sleepAwakeMinutes: (r.sleep_awake_minutes as number | null) ?? null,
    sleepStartAt: (r.sleep_start_at as string | null) ?? null,
    sleepEndAt: (r.sleep_end_at as string | null) ?? null,
    sleepSessions: 1,
    restingHrBpm: (r.resting_hr_bpm as number | null) ?? null,
    hrvMs: (r.hrv_ms as number | null) ?? null,
    spo2AvgPct: (r.spo2_avg_pct as number | null) ?? null,
    respiratoryRateBrpm: (r.respiratory_rate_brpm as number | null) ?? null,
    skinTempDeviationC: (r.skin_temp_deviation_c as number | null) ?? null,
  }));

  const bodyRows = ctx.sqlite
    .prepare(
      `SELECT date_iso, weight_kg, body_fat_pct, muscle_mass_kg, waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm
       FROM body_metrics
       WHERE date_iso <= ?
       ORDER BY date_iso ASC`
    )
    .all(todayIso) as Array<Record<string, unknown>>;

  const bodyMetrics: BodyMetricRow[] = bodyRows.map((r) => ({
    dateIso: r.date_iso as string,
    weightKg: (r.weight_kg as number | null) ?? null,
    bodyFatPct: (r.body_fat_pct as number | null) ?? null,
    muscleMassKg: (r.muscle_mass_kg as number | null) ?? null,
    waistCm: (r.waist_cm as number | null) ?? null,
    chestCm: (r.chest_cm as number | null) ?? null,
    hipCm: (r.hip_cm as number | null) ?? null,
    armCm: (r.arm_cm as number | null) ?? null,
    thighCm: (r.thigh_cm as number | null) ?? null,
  }));

  const workoutRows = ctx.sqlite
    .prepare(
      `SELECT id, date_iso, started_at, name, duration_minutes, pre_workout, perceived_difficulty,
              source, exercise_type, avg_hr_bpm, calories_kcal, distance_meters, elevation_gain_meters,
              max_hr_bpm, hr_zone_light_sec, hr_zone_moderate_sec, hr_zone_vigorous_sec, hr_zone_peak_sec
       FROM fitness_workouts
       WHERE date_iso <= ?
       ORDER BY date_iso ASC, started_at ASC, id ASC`
    )
    .all(todayIso) as Array<Record<string, unknown>>;

  const setRows = ctx.sqlite
    .prepare(
      `SELECT s.workout_id, s.exercise_id, e.name AS exercise_name, e.muscle_group,
              e.secondary_muscles_json, e.load_mode, e.load_unit, COALESCE(s.equipment, e.equipment) AS equipment,
              s.set_number, s.set_type, s.weight_kg, s.load_label, s.reps, s.rir, s.is_completed, s.is_pr
       FROM fitness_workout_sets s
       JOIN fitness_workouts w ON w.id = s.workout_id
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE w.date_iso <= ?
       ORDER BY s.workout_id ASC, s.set_number ASC, s.id ASC`
    )
    .all(todayIso) as Array<Record<string, unknown>>;

  const setsByWorkout = new Map<number, WorkoutSetRow[]>();
  for (const r of setRows) {
    const wId = r.workout_id as number;
    let sec: MuscleGroup[] = [];
    try {
      sec = JSON.parse((r.secondary_muscles_json as string) || '[]') as MuscleGroup[];
    } catch {
      sec = [];
    }
    const item: WorkoutSetRow = {
      exerciseId: r.exercise_id as number,
      exerciseName: r.exercise_name as string,
      muscleGroup: r.muscle_group as MuscleGroup,
      secondaryMuscles: sec,
      loadMode: r.load_mode as ExerciseLoadMode,
      loadUnit: (r.load_unit as string | null) ?? null,
      loadLabel: (r.load_label as string | null) ?? null,
      equipment: (r.equipment as ExerciseEquipment | null) ?? null,
      setNumber: (r.set_number as number) ?? 1,
      setType: (r.set_type as 'normal' | 'warmup' | 'failure' | 'dropset') ?? 'normal',
      weightKg: r.weight_kg as number,
      reps: r.reps as number,
      rir: (r.rir as number | null) ?? null,
      isCompleted: r.is_completed === 1,
      isPr: r.is_pr === 1,
    };
    const arr = setsByWorkout.get(wId);
    if (arr) arr.push(item);
    else setsByWorkout.set(wId, [item]);
  }

  const climbRows = ctx.sqlite
    .prepare(
      `SELECT r.workout_id, r.route_number, r.colors_json, r.manual_grade, r.grade_score, r.attempts, r.is_completed, r.is_pr
       FROM fitness_climbing_routes r
       JOIN fitness_workouts w ON w.id = r.workout_id
       WHERE w.date_iso <= ?
       ORDER BY r.workout_id ASC, r.route_number ASC, r.id ASC`
    )
    .all(todayIso) as Array<Record<string, unknown>>;

  const climbByWorkout = new Map<number, NonNullable<WorkoutLogRow['climbingRoutes']>>();
  for (const r of climbRows) {
    const wId = r.workout_id as number;
    let colors: string[] = [];
    try {
      colors = JSON.parse((r.colors_json as string) || '[]') as string[];
    } catch {
      colors = [];
    }
    const label = (r.manual_grade as string | null) ?? colors.join('/') ?? 'vía';
    const arr = climbByWorkout.get(wId) ?? [];
    arr.push({
      routeNumber: (r.route_number as number) ?? arr.length + 1,
      colors: colors as never[],
      manualGrade: (r.manual_grade as string | null) ?? null,
      gradeScore: r.grade_score as number,
      displayLabel: label,
      shortBadge: label,
      attempts: r.attempts as number,
      isCompleted: r.is_completed === 1,
      isPr: r.is_pr === 1,
    });
    climbByWorkout.set(wId, arr);
  }

  const workouts: WorkoutLogRow[] = workoutRows.map((r) => {
    const id = r.id as number;
    const source = (r.source as string) || 'manual';
    const exerciseType = (r.exercise_type as string | null) ?? null;
    const name = r.name as string;
    return {
      id,
      dateIso: r.date_iso as string,
      startedAt: r.started_at as number,
      name,
      routineName: null,
      linkedSource: null,
      activeZoneMinutes: null,
      durationMinutes: (r.duration_minutes as number) ?? 0,
      preWorkout: r.pre_workout === 1,
      perceivedDifficulty: (r.perceived_difficulty as WorkoutLogRow['perceivedDifficulty']) ?? null,
      source,
      exerciseType,
      activityKind: classifyWorkoutActivity(source, exerciseType, name),
      avgHrBpm: (r.avg_hr_bpm as number | null) ?? null,
      caloriesKcal: (r.calories_kcal as number | null) ?? null,
      distanceMeters: (r.distance_meters as number | null) ?? null,
      elevationGainMeters: (r.elevation_gain_meters as number | null) ?? null,
      sets: setsByWorkout.get(id) ?? [],
      climbingRoutes: climbByWorkout.get(id) ?? [],
    };
  });

  const dailyCheckins = loadDailyCheckinRows(ctx.sqlite, '2000-01-01', todayIso);
  const exercises = ctx.fitness.listExercises();
  const routines = ctx.fitness.listRoutines();

  return { dailyLogs, bodyMetrics, workouts, dailyCheckins, exercises, routines };
}
