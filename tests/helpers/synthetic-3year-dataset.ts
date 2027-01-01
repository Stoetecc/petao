import type Database from 'better-sqlite3';
import { mulberry32 } from '../../src/server/services/analytics/stats-rigor.js';
import { shiftDateIso } from '../../src/server/utils/time.js';

export interface Seeded3YearSummary {
  days: number;
  startDateIso: string;
  endDateIso: string;
  workouts: number;
  sets: number;
  climbingRoutes: number;
  healthLogs: number;
  bodyMetrics: number;
  checkins: number;
}

/**
 * Siembra un historial sintético determinista de 3 años (1.095 días, 2024-01-01 .. 2026-12-30,
 * incluyendo año bisiesto 2024 y 6 transiciones DST Europe/Madrid) en una sola transacción SQLite.
 */
export function seedSynthetic3YearDataset(
  sqlite: Database.Database,
  seed = 20261229
): Seeded3YearSummary {
  const rng = mulberry32(seed);
  const startDateIso = '2024-01-01';
  const days = 1095;
  const endDateIso = shiftDateIso(startDateIso, days - 1);
  const nowSec = Math.floor(Date.parse('2026-12-30T12:00:00Z') / 1000);

  let workouts = 0;
  let sets = 0;
  let climbingRoutes = 0;
  let healthLogs = 0;
  let bodyMetrics = 0;
  let checkins = 0;

  sqlite.transaction(() => {
    const insEx = sqlite.prepare(
      `INSERT INTO fitness_exercises (name, norm_name, muscle_group, equipment, load_mode, load_options_json, archived, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?)`
    );
    const exercises = [
      { id: Number(insEx.run('Press banca', 'press banca', 'chest', 'barbell', 'weight', '[]', nowSec, nowSec).lastInsertRowid), mode: 'weight', eq: 'barbell', baseW: 70 },
      { id: Number(insEx.run('Sentadilla', 'sentadilla', 'quads', 'barbell', 'weight', '[]', nowSec, nowSec).lastInsertRowid), mode: 'weight', eq: 'barbell', baseW: 90 },
      { id: Number(insEx.run('Peso muerto', 'peso muerto', 'hamstrings', 'barbell', 'weight', '[]', nowSec, nowSec).lastInsertRowid), mode: 'weight', eq: 'barbell', baseW: 110 },
      { id: Number(insEx.run('Press hombro', 'press hombro', 'shoulders', 'dumbbell', 'weight', '[]', nowSec, nowSec).lastInsertRowid), mode: 'weight', eq: 'dumbbell', baseW: 18 },
      { id: Number(insEx.run('Dominadas', 'dominadas', 'back', 'bodyweight', 'bodyweight', '[]', nowSec, nowSec).lastInsertRowid), mode: 'bodyweight', eq: 'bodyweight', baseW: 0 },
      { id: Number(insEx.run('Dominadas asistidas', 'dominadas asistidas', 'back', 'machine', 'assisted', '[]', nowSec, nowSec).lastInsertRowid), mode: 'assisted', eq: 'machine', baseW: 15 },
      { id: Number(insEx.run('Remo goma', 'remo goma', 'back', 'band', 'options', '["Verde","Azul","Negra"]', nowSec, nowSec).lastInsertRowid), mode: 'options', eq: 'band', baseW: 0 },
      { id: Number(insEx.run('Plancha', 'plancha', 'core', 'other', 'custom_number', '[]', nowSec, nowSec).lastInsertRowid), mode: 'custom_number', eq: 'other', baseW: 60 },
    ];

    const insHealth = sqlite.prepare(
      `INSERT INTO health_daily_logs (
         date_iso, steps, distance_meters, active_calories_kcal, total_calories_kcal,
         active_minutes, sleep_minutes, sleep_deep_minutes, sleep_rem_minutes,
         sleep_light_minutes, sleep_awake_minutes, sleep_start_at, sleep_end_at,
         sleep_sessions, resting_hr_bpm, hrv_ms, spo2_avg_pct,
         respiratory_rate_brpm, skin_temp_deviation_c, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`
    );

    const insWorkout = sqlite.prepare(
      `INSERT INTO fitness_workouts (
         name, date_iso, started_at, finished_at, duration_minutes,
         source, exercise_type, distance_meters, elevation_gain_meters,
         avg_hr_bpm, calories_kcal, perceived_difficulty, pre_workout, created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insSet = sqlite.prepare(
      `INSERT INTO fitness_workout_sets (
         workout_id, exercise_id, equipment, set_number, set_type,
         weight_kg, load_label, reps, rir, is_completed, is_pr, completed_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
    );

    const insRoute = sqlite.prepare(
      `INSERT INTO fitness_climbing_routes (
         workout_id, colors_json, manual_grade, is_completed, attempts, is_pr, completed_at, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    );

    const insBody = sqlite.prepare(
      `INSERT INTO body_metrics (date_iso, weight_kg, body_fat_pct, muscle_mass_kg, source, measured_at, updated_at)
       VALUES (?, ?, ?, ?, 'manual', ?, ?)`
    );

    const insCheckin = sqlite.prepare(
      `INSERT INTO daily_checkins (date_iso, energy_score, stress_score, tags_json, discomforts_json, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    );

    const insTelemetry = sqlite.prepare(
      `INSERT INTO fitness_workout_telemetry (
         workout_id, has_gps_track, series_json, summary_json, splits_json, fetched_at, updated_at
       ) VALUES (?, 1, ?, ?, '[]', ?, ?)`
    );

    const climbColors = ['["blue"]', '["green"]', '["orange"]', '["yellow"]', '["purple"]'];
    const diffOpts = ['easy', 'just_right', 'hard', 'max_effort'];

    for (let i = 0; i < days; i += 1) {
      const dateIso = shiftDateIso(startDateIso, i);
      const dayEpoch = Math.floor(Date.parse(`${dateIso}T18:00:00Z`) / 1000);
      const season = Math.sin((2 * Math.PI * i) / 365);

      // 1. Health daily log (~94% coverage, with occasional illness & constant MAD=0 stretch)
      if (rng() > 0.06) {
        const isIll = i % 180 === 90 || i % 180 === 91;
        const isFlatBand = i >= 400 && i <= 425;
        const sleepMin = isIll ? 330 : isFlatBand ? 420 : Math.round(390 + rng() * 90);
        const hrv = isIll ? 32 : isFlatBand ? 60 : Math.round((55 + season * 6 + rng() * 20) * 10) / 10;
        const rhr = isIll ? 68 : isFlatBand ? 54 : Math.round(52 - season * 3 + rng() * 8);
        const spo2 = isIll ? 93.2 : Math.round((96.5 + rng() * 2.5) * 10) / 10;
        const rr = isIll ? 18.2 : Math.round((13.5 + rng() * 2.2) * 10) / 10;
        const temp = isIll ? 0.7 : Math.round((rng() * 0.4 - 0.2) * 100) / 100;
        const steps = Math.round(5500 + rng() * 9000);
        insHealth.run(
          dateIso,
          steps,
          Math.round(steps * 0.74),
          Math.round(320 + rng() * 480),
          Math.round(2100 + rng() * 600),
          Math.round(25 + rng() * 70),
          sleepMin,
          Math.round(sleepMin * 0.2),
          Math.round(sleepMin * 0.22),
          Math.round(sleepMin * 0.52),
          Math.round(sleepMin * 0.06),
          `${shiftDateIso(dateIso, -1)}T23:30:00`,
          `${dateIso}T06:45:00`,
          rhr,
          hrv,
          spo2,
          rr,
          temp,
          nowSec
        );
        healthLogs += 1;
      }

      // 2. Strength workout (~3-4x/week)
      if (i % 7 === 0 || i % 7 === 2 || i % 7 === 4) {
        const dur = 50 + Math.round(rng() * 25);
        const wId = Number(
          insWorkout.run(
            `Fuerza ${i % 2 === 0 ? 'Torso' : 'Pierna'}`,
            dateIso,
            dayEpoch,
            dayEpoch + dur * 60,
            dur,
            'manual',
            null,
            null,
            null,
            122 + Math.round(rng() * 18),
            340 + Math.round(rng() * 140),
            diffOpts[Math.floor(rng() * diffOpts.length)]!,
            rng() > 0.6 ? 1 : 0,
            dayEpoch,
            dayEpoch
          ).lastInsertRowid
        );
        workouts += 1;

        for (let ei = 0; ei < 4; ei += 1) {
          const ex = exercises[(i + ei) % exercises.length]!;
          for (let s = 1; s <= 3; s += 1) {
            const prog = 1 + (i / days) * 0.2;
            const weightKg = ex.mode === 'weight' ? Math.round(ex.baseW * prog * 2) / 2 : ex.baseW;
            const loadLabel = ex.mode === 'options' ? 'Azul' : null;
            const reps = 6 + Math.floor(rng() * 6);
            const rir = rng() > 0.15 ? Math.floor(rng() * 4) : null;
            insSet.run(
              wId,
              ex.id,
              ex.eq,
              s,
              s === 1 ? 'warmup' : 'normal',
              weightKg,
              loadLabel,
              reps,
              rir,
              rng() > 0.94 ? 1 : 0,
              dayEpoch + ei * 600 + s * 120,
              dayEpoch
            );
            sets += 1;
          }
        }
      }

      // 3. Climbing workout (~1x/week)
      if (i % 7 === 3) {
        const dur = 65;
        const wId = Number(
          insWorkout.run(
            'Escalada indoor',
            dateIso,
            dayEpoch,
            dayEpoch + dur * 60,
            dur,
            'manual',
            'climbing',
            null,
            null,
            128,
            410,
            'hard',
            0,
            dayEpoch,
            dayEpoch
          ).lastInsertRowid
        );
        workouts += 1;
        for (let r = 0; r < 6; r += 1) {
          insRoute.run(
            wId,
            climbColors[Math.floor(rng() * climbColors.length)]!,
            r === 5 ? '6B' : null,
            rng() > 0.25 ? 1 : 0,
            1 + Math.floor(rng() * 4),
            rng() > 0.92 ? 1 : 0,
            dayEpoch + r * 300,
            dayEpoch
          );
          climbingRoutes += 1;
        }
      }

      // 4. Cardio / GPS workout (~2x/week)
      if (i % 7 === 1 || i % 7 === 5) {
        const isCycling = i % 14 === 5;
        const dur = isCycling ? 65 : 38;
        const distM = isCycling ? 22000 + Math.round(rng() * 8000) : 5500 + Math.round(rng() * 4500);
        const wId = Number(
          insWorkout.run(
            isCycling ? 'Ruta bici' : 'Rodaje',
            dateIso,
            dayEpoch - 3600,
            dayEpoch - 3600 + dur * 60,
            dur,
            'google_health',
            isCycling ? 'BIKING' : 'RUNNING',
            distM,
            isCycling ? 320 : 60,
            142 + Math.round(rng() * 18),
            isCycling ? 520 : 410,
            null,
            0,
            dayEpoch,
            dayEpoch
          ).lastInsertRowid
        );
        workouts += 1;

        if (i % 21 === 1) {
          const pointCount = 720;
          const totalSec = dur * 60;
          const pts = Array.from({ length: pointCount }, (_, idx) => ({
            tSec: Math.round((totalSec / (pointCount - 1)) * idx),
            distMeters: Math.round((distM / (pointCount - 1)) * idx),
            lat: Math.round((40.4 + idx * 0.00004) * 1e6) / 1e6,
            lon: Math.round((-3.7 + idx * 0.00004) * 1e6) / 1e6,
            altMeters: Math.round((620 + Math.sin(idx / 30) * 18) * 10) / 10,
            hrBpm: 138 + Math.round(Math.sin(idx / 45) * 12),
            paceSecPerKm: isCycling ? 140 : 320,
            cadenceSpm: isCycling ? null : 170,
          }));
          insTelemetry.run(wId, JSON.stringify(pts), JSON.stringify({}), nowSec, nowSec);
        }
      }

      // 5. Body metrics (~2x/week + deliberate plateau)
      if (i % 3 === 0) {
        const inPlateau = i >= 600 && i <= 624;
        const weight = inPlateau ? 74.2 : Math.round((76.5 - (i / days) * 2.5 + rng() * 0.6) * 10) / 10;
        insBody.run(
          dateIso,
          weight,
          Math.round((16.0 - (i / days) * 1.4 + rng() * 0.4) * 10) / 10,
          Math.round((34.2 + (i / days) * 0.8 + rng() * 0.2) * 10) / 10,
          nowSec,
          nowSec
        );
        bodyMetrics += 1;
      }

      // 6. Daily check-ins (~55% coverage)
      if (rng() > 0.45) {
        const tags = rng() > 0.7 ? '["pre_workout"]' : rng() > 0.85 ? '["enfermo"]' : '[]';
        const disc = rng() > 0.88 ? '{"shoulder_left":1}' : '{}';
        insCheckin.run(
          dateIso,
          1 + Math.floor(rng() * 5),
          1 + Math.floor(rng() * 5),
          tags,
          disc,
          nowSec,
          nowSec
        );
        checkins += 1;
      }
    }
  })();

  return { days, startDateIso, endDateIso, workouts, sets, climbingRoutes, healthLogs, bodyMetrics, checkins };
}
