import type Database from 'better-sqlite3';
import {
  formatClimbingRouteLabel,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../shared/climbing.js';
import {
  MUSCLE_GROUP_LABELS,
  STRENGTH_MUSCLE_GROUPS,
} from '../../../shared/muscle-taxonomy.js';
import type {
  AnnualWrappedPayloadDTO,
  ClimbingColorId,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
} from '../../../shared/types.js';
import {
  getLocalDatePartsInTz,
  getLocalHourMinuteInTz,
  nowUnix,
  parseLocalDateTimeIsoToUnixInTz,
} from '../../utils/time.js';
import {
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  round1,
} from '../fitness/shared.js';
import { sanitizeUntrustedPromptText } from '../health-coach/prompts.js';
import type { SettingsService } from '../settings.js';
import { MONTH_NAMES_ES } from './helpers.js';

export function collectAnnualLlmAnecdotes(
  sqlite: Database.Database,
  settings: SettingsService,
  timeZone: string,
  year: number,
  payload: AnnualWrappedPayloadDTO
) {
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;
  const nowParts = getLocalDatePartsInTz(nowUnix(), timeZone);
  const maxMonth =
    payload.isPreview && year === nowParts.year
      ? Number(nowParts.yearMonth.slice(5, 7))
      : 12;

  // 1. Mes más vago (dentro del tramo activo hasta el mes actual)
  const monthly = (payload.overview.monthlyWorkouts ?? []).filter(
    (m) => m.month <= maxMonth
  );
  const firstActiveIdx = monthly.findIndex((m) => m.workouts > 0);
  const activeSpan = firstActiveIdx >= 0 ? monthly.slice(firstActiveIdx) : [];
  const laziestCandidate = activeSpan
    .slice()
    .sort((a, b) => a.workouts - b.workouts || a.month - b.month)[0];
  const laziestMonth =
    laziestCandidate &&
    laziestCandidate.label !== payload.overview.peakMonth?.monthLabel?.slice(0, 3)
      ? {
          month: MONTH_NAMES_ES[laziestCandidate.month - 1] ?? laziestCandidate.label,
          workouts: laziestCandidate.workouts,
        }
      : null;

  // 2. Sesiones extremas y notas reales de entrenamiento
  const wRows = sqlite
    .prepare(
      `SELECT w.id, w.name, w.date_iso, w.duration_minutes, w.pre_workout,
              w.source, w.exercise_type, w.notes,
              EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id) AS has_routes
       FROM fitness_workouts w
       WHERE w.date_iso >= ? AND w.date_iso <= ?
       ORDER BY w.date_iso ASC, w.id ASC`
    )
    .all(yearStart, yearEnd) as Array<{
    id: number;
    name: string;
    date_iso: string;
    duration_minutes: number;
    pre_workout: number;
    source: string;
    exercise_type: string | null;
    notes: string | null;
    has_routes: number;
  }>;

  const validWorkouts = wRows.filter((w) => {
    const kind =
      w.has_routes > 0
        ? 'indoor_climbing'
        : classifyWorkoutActivity(w.source, w.exercise_type, w.name);
    return kind !== 'walking';
  });

  const withDuration = validWorkouts.filter((w) => w.duration_minutes > 0);
  const longestRow = withDuration
    .slice()
    .sort((a, b) => b.duration_minutes - a.duration_minutes)[0];
  const shortestRow = withDuration
    .slice()
    .sort((a, b) => a.duration_minutes - b.duration_minutes)[0];

  const pickSample = <T>(arr: T[], limit: number): T[] => {
    if (arr.length <= limit) return arr;
    const out: T[] = [];
    const step = (arr.length - 1) / Math.max(1, limit - 1);
    for (let i = 0; i < limit; i += 1) {
      out.push(arr[Math.round(i * step)]!);
    }
    return out;
  };

  const rawWorkoutNotes = validWorkouts
    .filter((w) => w.notes && w.notes.trim().length > 0)
    .map((w) => ({
      dateIso: w.date_iso,
      workout: sanitizeUntrustedPromptText(w.name, 100) ?? w.name,
      note: sanitizeUntrustedPromptText(w.notes, 140) ?? '',
    }))
    .filter((w) => w.note.length > 0);
  const workoutNotes = pickSample(rawWorkoutNotes, 6);

  // 3. Notas reales de check-in
  const rawCheckinNotes = (
    sqlite
      .prepare(
        `SELECT date_iso, energy_score, stress_score, notes
         FROM daily_checkins
         WHERE date_iso >= ? AND date_iso <= ? AND notes IS NOT NULL AND trim(notes) != ''
         ORDER BY date_iso ASC`
      )
      .all(yearStart, yearEnd) as Array<{
      date_iso: string;
      energy_score: number | null;
      stress_score: number | null;
      notes: string;
    }>
  )
    .map((c) => ({
      dateIso: c.date_iso,
      energy: c.energy_score,
      stress: c.stress_score,
      note: sanitizeUntrustedPromptText(c.notes, 140) ?? '',
    }))
    .filter((c) => c.note.length > 0);
  const checkinNotes = pickSample(rawCheckinNotes, 6);

  // 4. PRs concretos del año, top 6 ejercicios y mapa muscular completo
  const strengthPrRows = sqlite
    .prepare(
      `SELECT e.name AS exercise_name, s.weight_kg, s.reps, w.date_iso
       FROM fitness_workout_sets s
       JOIN fitness_workouts w ON w.id = s.workout_id
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE w.date_iso >= ? AND w.date_iso <= ? AND s.is_completed = 1 AND s.is_pr = 1
       ORDER BY w.date_iso DESC, s.weight_kg DESC
       LIMIT 10`
    )
    .all(yearStart, yearEnd) as Array<{
    exercise_name: string;
    weight_kg: number;
    reps: number;
    date_iso: string;
  }>;

  const climbPrRows = sqlite
    .prepare(
      `SELECT r.colors_json, r.manual_grade, r.attempts, w.date_iso
       FROM fitness_climbing_routes r
       JOIN fitness_workouts w ON w.id = r.workout_id
       WHERE w.date_iso >= ? AND w.date_iso <= ? AND r.is_completed = 1 AND r.is_pr = 1
       ORDER BY w.date_iso DESC
       LIMIT 4`
    )
    .all(yearStart, yearEnd) as Array<{
    colors_json: string;
    manual_grade: string | null;
    attempts: number;
    date_iso: string;
  }>;

  const prsList = [
    ...strengthPrRows.map(
      (p) => `${p.date_iso}: ${p.exercise_name} (${round1(p.weight_kg)} kg × ${p.reps})`
    ),
    ...climbPrRows.map((r) => {
      let colors: ClimbingColorId[] = [];
      try {
        const parsed = JSON.parse(r.colors_json);
        if (Array.isArray(parsed)) colors = normalizeClimbingColors(parsed);
      } catch {
        colors = [];
      }
      const label = formatClimbingRouteLabel({
        colors,
        manualGrade: normalizeManualClimbingGrade(r.manual_grade),
      });
      return `${r.date_iso}: Escalada ${label} (${r.attempts} intento/s)`;
    }),
  ].slice(0, 12);

  const setRows = sqlite
    .prepare(
      `SELECT s.exercise_id, e.name AS exercise_name, e.muscle_group, e.secondary_muscles_json,
              COALESCE(s.equipment, e.equipment) AS eff_equipment, e.load_mode,
              s.set_type, s.weight_kg, s.reps
       FROM fitness_workout_sets s
       JOIN fitness_workouts w ON w.id = s.workout_id
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE w.date_iso >= ? AND w.date_iso <= ? AND s.is_completed = 1 AND s.set_type != 'warmup'`
    )
    .all(yearStart, yearEnd) as Array<{
    exercise_id: number;
    exercise_name: string;
    muscle_group: string;
    secondary_muscles_json: string | null;
    eff_equipment: string | null;
    load_mode: string;
    set_type: string;
    weight_kg: number;
    reps: number;
  }>;

  const exMap = new Map<string, { name: string; setsCount: number; volumeKg: number }>();
  const muscleMap = new Map<MuscleGroup, number>();
  for (const s of setRows) {
    const vol = computeEffectiveSetVolumeKg(
      (s.load_mode || 'weight') as ExerciseLoadMode,
      round1(s.weight_kg),
      s.reps,
      s.eff_equipment as ExerciseEquipment | null
    );
    const exKey = String(s.exercise_id);
    const prev = exMap.get(exKey) ?? { name: s.exercise_name, setsCount: 0, volumeKg: 0 };
    prev.setsCount += 1;
    prev.volumeKg += vol;
    exMap.set(exKey, prev);

    if (s.set_type !== 'warmup') {
      const mg = s.muscle_group as MuscleGroup;
      muscleMap.set(mg, (muscleMap.get(mg) ?? 0) + 1);
      if (s.secondary_muscles_json) {
        try {
          const secArr = JSON.parse(s.secondary_muscles_json);
          if (Array.isArray(secArr)) {
            for (const sec of secArr) {
              if (typeof sec === 'string' && sec !== mg) {
                muscleMap.set(sec as MuscleGroup, (muscleMap.get(sec as MuscleGroup) ?? 0) + 0.5);
              }
            }
          }
        } catch {
          // Ignorar
        }
      }
    }
  }

  const topExercises = [...exMap.values()]
    .sort((a, b) => b.setsCount - a.setsCount || b.volumeKg - a.volumeKg)
    .slice(0, 6)
    .map((e) => ({
      name: e.name,
      setsCount: e.setsCount,
      volumeKg: Math.round(e.volumeKg),
    }));

  const fullMuscleMap = STRENGTH_MUSCLE_GROUPS.map((mg) => ({
    label: MUSCLE_GROUP_LABELS[mg],
    effectiveSets: round1(muscleMap.get(mg) ?? 0),
  })).sort((a, b) => b.effectiveSets - a.effectiveSets);

  // 5. Extremos de sueño y biometría (omitido si el módulo de Salud está desactivado)
  const healthEnabled = settings.getInternal().healthModuleEnabled;
  const sleepRows = healthEnabled
    ? (sqlite
        .prepare(
          `SELECT date_iso, sleep_minutes, sleep_start_at, hrv_ms, resting_hr_bpm
           FROM health_daily_logs
           WHERE date_iso >= ? AND date_iso <= ?
           ORDER BY date_iso ASC`
        )
        .all(yearStart, yearEnd) as Array<{
        date_iso: string;
        sleep_minutes: number | null;
        sleep_start_at: string | null;
        hrv_ms: number | null;
        resting_hr_bpm: number | null;
      }>)
    : [];

  let shortestSleep: { dateIso: string; hours: number; bedtime: string | null } | null = null;
  let latestBedtime: {
    dateIso: string;
    hhmm: string;
    normMin: number;
    sleepHours: number | null;
  } | null = null;
  let nightsUnder6h = 0;
  let worstHrvNight: {
    dateIso: string;
    hrvMs: number;
    sleepHours: number | null;
    restingHrBpm: number | null;
  } | null = null;

  for (const r of sleepRows) {
    let bedHhmm: string | null = null;
    let bedNormMin: number | null = null;
    const isMainSleep = r.sleep_minutes == null || r.sleep_minutes >= 180;
    if (r.sleep_start_at && isMainSleep) {
      const u = parseLocalDateTimeIsoToUnixInTz(r.sleep_start_at, timeZone);
      if (u != null) {
        const hm = getLocalHourMinuteInTz(new Date(u * 1000), timeZone);
        bedHhmm = hm.hhmm;
        const rawMin = hm.hour * 60 + hm.minute;
        bedNormMin = rawMin < 12 * 60 ? rawMin + 1440 : rawMin;
      }
    }

    if (r.sleep_minutes != null && r.sleep_minutes >= 60) {
      const hours = round1(r.sleep_minutes / 60);
      if (r.sleep_minutes < 360) nightsUnder6h += 1;
      if (!shortestSleep || hours < shortestSleep.hours) {
        shortestSleep = { dateIso: r.date_iso, hours, bedtime: bedHhmm };
      }
    }

    if (bedNormMin != null && bedHhmm) {
      if (!latestBedtime || bedNormMin > latestBedtime.normMin) {
        latestBedtime = {
          dateIso: r.date_iso,
          hhmm: bedHhmm,
          normMin: bedNormMin,
          sleepHours: r.sleep_minutes != null ? round1(r.sleep_minutes / 60) : null,
        };
      }
    }

    if (r.hrv_ms != null && r.hrv_ms > 0) {
      const hrv = round1(r.hrv_ms);
      if (!worstHrvNight || hrv < worstHrvNight.hrvMs) {
        worstHrvNight = {
          dateIso: r.date_iso,
          hrvMs: hrv,
          sleepHours: r.sleep_minutes != null ? round1(r.sleep_minutes / 60) : null,
          restingHrBpm: r.resting_hr_bpm,
        };
      }
    }
  }

  return {
    laziestMonth,
    longestSession: longestRow
      ? {
          name: longestRow.name,
          dateIso: longestRow.date_iso,
          minutes: longestRow.duration_minutes,
          preWorkout: longestRow.pre_workout === 1,
        }
      : null,
    shortestSession:
      shortestRow && shortestRow.id !== longestRow?.id
        ? {
            name: shortestRow.name,
            dateIso: shortestRow.date_iso,
            minutes: shortestRow.duration_minutes,
          }
        : null,
    prsList,
    topExercises,
    fullMuscleMap,
    topSubgroups: payload.anatomy.topSubgroups ?? [],
    neglectedEssentialSubgroup: payload.anatomy.neglectedEssentialSubgroup ?? null,
    perceivedDifficulty: payload.overview.perceivedDifficulty ?? null,
    cardioRoutesSummary: payload.cardioRoutes
      ? {
          sessionsCount: payload.cardioRoutes.sessionsCount,
          gpsRoutesCount: payload.cardioRoutes.gpsRoutesCount,
          totalDistanceKm: payload.cardioRoutes.totalDistanceKm,
          totalElevationGainM: payload.cardioRoutes.totalElevationGainM,
          longestRoute: payload.cardioRoutes.longestRoute,
          bestEfforts: payload.cardioRoutes.bestEfforts,
          aerobicEfficiency: payload.cardioRoutes.aerobicEfficiency,
        }
      : null,
    sleepExtremes: {
      shortestSleep,
      latestBedtime: latestBedtime
        ? {
            dateIso: latestBedtime.dateIso,
            bedtime: latestBedtime.hhmm,
            sleepHours: latestBedtime.sleepHours,
          }
        : null,
      nightsUnder6h,
      worstHrvNight,
      bestHrvNight: payload.health.bestRecoveryNight,
    },
    workoutNotes,
    checkinNotes,
  };
}
