import type Database from 'better-sqlite3';
import { round1, round2, safeJsonParse } from '../../../shared/math.js';
import type {
  CoachNumberCheckDTO,
  CoachPostWorkoutDebriefDTO,
  CoachPostWorkoutLlmDebriefDTO,
  ExerciseEquipment,
  WorkoutActivityKind,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import type { WorkoutSetRow } from '../analytics/index.js';
import { classifyCardioSubtype } from '../fitness/cardio-overview.js';
import {
  classifyWorkoutActivity,
  computeAssistedPerformanceScore,
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
} from '../fitness.js';
import { sanitizeUntrustedPromptText } from './prompts.js';
import { numberCheck } from './validate.js';

export interface PostWorkoutKeyExerciseContext {
  ejercicio: string;
  loadMode: WorkoutSetRow['loadMode'];
  series: number;
  mejorSerie: {
    weightKg: number;
    reps: number;
    rir: number | null;
    loadLabel: string | null;
    isPr: boolean;
    score: number;
  };
  vs8Semanas: {
    mejorPrevio: number;
    deltaPct: number;
  } | null;
  vsPrVitalicio: {
    mejorPrevio: number;
    deltaPct: number;
  } | null;
}

function scoreSetForLoadMode(s: {
  loadMode: WorkoutSetRow['loadMode'];
  weightKg: number;
  reps: number;
}): number {
  if (s.reps <= 0) return 0;
  if (s.loadMode === 'assisted') {
    return round1(computeAssistedPerformanceScore(Math.max(0, s.weightKg), s.reps));
  }
  if (s.loadMode === 'weight' && s.weightKg > 0) {
    return round1(computeEstimated1Rm(s.weightKg, s.reps));
  }
  if (s.loadMode === 'bodyweight') {
    return round1(s.reps + Math.max(0, s.weightKg) * 0.25);
  }
  return round1(s.reps * (s.weightKg > 0 ? s.weightKg : 1));
}

export function buildPostWorkoutKeyExercises(params: {
  sqlite: Database.Database;
  workoutId: number;
  dateIso: string;
  effSets: WorkoutSetRow[];
}): PostWorkoutKeyExerciseContext[] {
  const { sqlite, workoutId, dateIso, effSets } = params;
  if (effSets.length === 0) return [];

  const blocks = new Map<
    string,
    {
      exerciseId: number;
      equipment: ExerciseEquipment | null;
      loadMode: WorkoutSetRow['loadMode'];
      exerciseName: string;
      sets: WorkoutSetRow[];
      volumeKg: number;
      hasPr: boolean;
      bestSet: WorkoutSetRow;
      bestScore: number;
    }
  >();

  for (const s of effSets) {
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const score = scoreSetForLoadMode(s);
    const vol = computeEffectiveSetVolumeKg(
      s.loadMode,
      Math.max(0, s.weightKg),
      Math.max(0, s.reps),
      s.equipment,
      s.exerciseName
    );
    const existing = blocks.get(key);
    if (!existing) {
      blocks.set(key, {
        exerciseId: s.exerciseId,
        equipment: s.equipment,
        loadMode: s.loadMode,
        exerciseName: s.exerciseName,
        sets: [s],
        volumeKg: vol,
        hasPr: s.isPr,
        bestSet: s,
        bestScore: score,
      });
    } else {
      existing.sets.push(s);
      existing.volumeKg += vol;
      if (s.isPr) existing.hasPr = true;
      if (score > existing.bestScore) {
        existing.bestScore = score;
        existing.bestSet = s;
      }
    }
  }

  // Top 6 blocks prioritizing PRs, set count, and volume
  const topBlocks = [...blocks.values()]
    .sort(
      (a, b) =>
        Number(b.hasPr) - Number(a.hasPr) ||
        b.sets.length - a.sets.length ||
        b.volumeKg - a.volumeKg
    )
    .slice(0, 6);

  const exIds = [...new Set(topBlocks.map((b) => b.exerciseId))];
  const placeholders = exIds.map(() => '?').join(',');
  const win8wStart = shiftDateIso(dateIso, -56);

  const priorRows = sqlite
    .prepare(
      `SELECT s.exercise_id, w.date_iso, COALESCE(s.equipment, e.equipment) AS equipment,
              e.load_mode, s.weight_kg, s.reps
       FROM fitness_workout_sets s
       JOIN fitness_workouts w ON w.id = s.workout_id
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE s.exercise_id IN (${placeholders})
         AND w.id != ?
         AND (w.date_iso < ? OR (w.date_iso = ? AND w.id < ?))
         AND s.is_completed = 1 AND s.set_type != 'warmup' AND s.reps > 0`
    )
    .all(...exIds, workoutId, dateIso, dateIso, workoutId) as Array<{
    exercise_id: number;
    date_iso: string;
    equipment: ExerciseEquipment | null;
    load_mode: WorkoutSetRow['loadMode'];
    weight_kg: number;
    reps: number;
  }>;

  const bestLifetimeByKey = new Map<string, number>();
  const best8wByKey = new Map<string, number>();

  for (const r of priorRows) {
    const key = `${r.exercise_id}::${r.equipment ?? ''}`;
    const score = scoreSetForLoadMode({
      loadMode: r.load_mode,
      weightKg: r.weight_kg,
      reps: r.reps,
    });
    if (score <= 0) continue;
    const prevLife = bestLifetimeByKey.get(key) ?? 0;
    if (score > prevLife) bestLifetimeByKey.set(key, score);
    if (r.date_iso >= win8wStart) {
      const prev8w = best8wByKey.get(key) ?? 0;
      if (score > prev8w) best8wByKey.set(key, score);
    }
  }

  return topBlocks.map((b) => {
    const key = `${b.exerciseId}::${b.equipment ?? ''}`;
    const prev8w = best8wByKey.get(key) ?? null;
    const prevLife = bestLifetimeByKey.get(key) ?? null;
    const safeName = sanitizeUntrustedPromptText(b.exerciseName, 100) ?? b.exerciseName;
    const safeLoadLabel = sanitizeUntrustedPromptText(b.bestSet.loadLabel, 40);

    return {
      ejercicio: safeName,
      loadMode: b.loadMode,
      series: b.sets.length,
      mejorSerie: {
        weightKg: b.bestSet.weightKg,
        reps: b.bestSet.reps,
        rir: b.bestSet.rir,
        loadLabel: safeLoadLabel,
        isPr: b.hasPr,
        score: b.bestScore,
      },
      vs8Semanas:
        prev8w != null && prev8w > 0 && b.bestScore > 0
          ? {
              mejorPrevio: prev8w,
              deltaPct: round1(((b.bestScore - prev8w) / prev8w) * 100),
            }
          : null,
      vsPrVitalicio:
        prevLife != null && prevLife > 0 && b.bestScore > 0
          ? {
              mejorPrevio: prevLife,
              deltaPct: round1(((b.bestScore - prevLife) / prevLife) * 100),
            }
          : null,
    };
  });
}

export function buildPostWorkoutCompactContext(
  base: Omit<
    CoachPostWorkoutDebriefDTO,
    'llmDebrief' | 'llmRunId' | 'llmCached' | 'llmModel' | 'llmMs'
  >,
  extras?: {
    notes?: string | null;
    keyExercises?: PostWorkoutKeyExerciseContext[];
  }
) {
  const safeNotes = sanitizeUntrustedPromptText(extras?.notes, 400);
  const keyExercises = extras?.keyExercises ?? [];

  return {
    entreno: base.workoutName,
    tipoActividad: base.activityKind ?? 'strength',
    fecha: base.dateIso,
    duracionMin: base.durationMinutes,
    dificultadPercibida: base.perceivedDifficulty ?? null,
    ...(base.isDeload
      ? {
          esSesionDescarga: true,
          notaDescarga: 'Sesión de descarga intencionada: evalúa cumplimiento del margen RIR y recuperación en vez de penalizar el menor volumen frente a la media.',
        }
      : {}),
    ...(safeNotes ? { notasSesion: safeNotes } : {}),
    series: base.totalSets,
    volumenKg: base.totalVolumeKg,
    prs: base.prCount,
    cargaSesion: base.sessionLoadScore,
    caidaIntraSeriePct: base.intraSetFatigueDropPct,
    rirMedio: base.avgRir,
    volumenVsMediaPct: base.volumeVsRoutineAvgPct,
    mejorasE1Rm: base.estimated1RmGains.slice(0, 5),
    ...(keyExercises.length > 0 ? { ejerciciosClave: keyExercises } : {}),
    ...(base.climbingSummary ? { escalada: base.climbingSummary } : {}),
    ...(base.cardioSummary ? { cardio: base.cardioSummary } : {}),
    acwrPost: base.acwrAfter,
    recomendacionSuenoBase: base.nextSessionSleepRecommendation,
  };
}

export function verifyPostWorkoutDebriefNumbers(
  debrief: CoachPostWorkoutLlmDebriefDTO,
  context: unknown
): CoachNumberCheckDTO {
  const text = [
    debrief.headline,
    debrief.summary,
    ...debrief.highlights,
    debrief.nextTimeFocus,
  ]
    .filter(Boolean)
    .join(' ');
  return numberCheck(text, context);
}

export function buildPostWorkoutCardioSummary(params: {
  sqlite: Database.Database;
  workoutId: number;
  activityKind: WorkoutActivityKind;
  workoutRow: {
    date_iso: string;
    duration_minutes: number;
    name: string;
    exercise_type: string | null;
    avg_hr_bpm: number | null;
    distance_meters: number | null;
    pace_sec_per_km: number | null;
    elevation_gain_meters: number | null;
    steps: number | null;
    active_zone_minutes: number | null;
    gps_imported: number | null;
    route_place_label: string | null;
    max_hr_bpm: number | null;
    cadence_avg_spm: number | null;
    hr_zone_light_sec: number | null;
    hr_zone_moderate_sec: number | null;
    hr_zone_vigorous_sec: number | null;
    hr_zone_peak_sec: number | null;
  };
}): NonNullable<CoachPostWorkoutDebriefDTO['cardioSummary']> {
  const { sqlite, workoutId, activityKind, workoutRow } = params;
  const win90Start = shiftDateIso(workoutRow.date_iso, -90);
  const currentSubtype = classifyCardioSubtype(
    workoutRow.exercise_type,
    workoutRow.name,
    activityKind
  ).subtype;
  const priorCardioRows = sqlite
    .prepare(
      `SELECT distance_meters, pace_sec_per_km, source, exercise_type, name
       FROM fitness_workouts
       WHERE id != ? AND date_iso >= ?
         AND (date_iso < ? OR (date_iso = ? AND id < ?))
         AND (distance_meters IS NOT NULL OR pace_sec_per_km IS NOT NULL)`
    )
    .all(workoutId, win90Start, workoutRow.date_iso, workoutRow.date_iso, workoutId) as Array<{
    distance_meters: number | null;
    pace_sec_per_km: number | null;
    source: string;
    exercise_type: string | null;
    name: string;
  }>;
  const sameKindPrior = priorCardioRows.filter((r) => {
    const k = classifyWorkoutActivity(r.source, r.exercise_type, r.name);
    if (k === 'strength' || k === 'indoor_climbing') return false;
    return classifyCardioSubtype(r.exercise_type, r.name, k).subtype === currentSubtype;
  });
  const priorDists = sameKindPrior
    .map((r) => r.distance_meters)
    .filter((v): v is number => v != null && v > 0);
  const priorPaces = sameKindPrior
    .map((r) => r.pace_sec_per_km)
    .filter((v): v is number => v != null && v > 0);

  const avgPriorDist =
    priorDists.length > 0 ? priorDists.reduce((a, b) => a + b, 0) / priorDists.length : null;
  const avgPriorPace =
    priorPaces.length > 0 ? priorPaces.reduce((a, b) => a + b, 0) / priorPaces.length : null;

  const distanceVsAvg90dPct =
    avgPriorDist != null && avgPriorDist > 0 && workoutRow.distance_meters != null && workoutRow.distance_meters > 0
      ? round1(((workoutRow.distance_meters - avgPriorDist) / avgPriorDist) * 100)
      : null;
  const paceVsAvg90dPct =
    avgPriorPace != null && avgPriorPace > 0 && workoutRow.pace_sec_per_km != null && workoutRow.pace_sec_per_km > 0
      ? round1(((workoutRow.pace_sec_per_km - avgPriorPace) / avgPriorPace) * 100)
      : null;

  let hrZones: NonNullable<CoachPostWorkoutDebriefDTO['cardioSummary']>['hrZones'] = null;
  if (
    workoutRow.hr_zone_light_sec != null ||
    workoutRow.hr_zone_moderate_sec != null ||
    workoutRow.hr_zone_vigorous_sec != null ||
    workoutRow.hr_zone_peak_sec != null
  ) {
    const lightSec = Math.max(0, Math.round(workoutRow.hr_zone_light_sec ?? 0));
    const moderateSec = Math.max(0, Math.round(workoutRow.hr_zone_moderate_sec ?? 0));
    const vigorousSec = Math.max(0, Math.round(workoutRow.hr_zone_vigorous_sec ?? 0));
    const peakSec = Math.max(0, Math.round(workoutRow.hr_zone_peak_sec ?? 0));
    const totalSec = lightSec + moderateSec + vigorousSec + peakSec;
    if (totalSec > 0) {
      hrZones = { lightSec, moderateSec, vigorousSec, peakSec, totalSec };
    }
  }

  const elevBonus = (workoutRow.elevation_gain_meters ?? 0) * 0.08;
  const aerobicLoadScore = round1(
    hrZones
      ? (hrZones.lightSec / 60) * 0.4 +
          (hrZones.moderateSec / 60) * 1.0 +
          (hrZones.vigorousSec / 60) * 1.8 +
          (hrZones.peakSec / 60) * 2.5 +
          elevBonus
      : workoutRow.active_zone_minutes != null && workoutRow.active_zone_minutes > 0
        ? workoutRow.active_zone_minutes + elevBonus
        : workoutRow.duration_minutes * 0.5 + elevBonus
  );

  let cardiacDriftPct: number | null = null;
  let hasGpsTrack = workoutRow.gps_imported === 1;
  let telPlaceLabel: string | null = null;
  let telElevationGain: number | null = null;
  let telAvgCadence: number | null = null;
  let telMaxHr: number | null = null;
  try {
    const telRow = sqlite
      .prepare('SELECT has_gps_track, place_label, summary_json FROM fitness_workout_telemetry WHERE workout_id = ? LIMIT 1')
      .get(workoutId) as { has_gps_track: number; place_label: string | null; summary_json: string } | undefined;
    if (telRow) {
      hasGpsTrack = telRow.has_gps_track === 1;
      telPlaceLabel = telRow.place_label;
      const parsedSummary = safeJsonParse<{
        cardiacDriftPct?: number | null;
        elevationGainMeters?: number | null;
        avgCadenceSpm?: number | null;
        maxHrBpm?: number | null;
      }>(telRow.summary_json, {});
      if (typeof parsedSummary.cardiacDriftPct === 'number' && Number.isFinite(parsedSummary.cardiacDriftPct)) {
        cardiacDriftPct = parsedSummary.cardiacDriftPct;
      }
      if (typeof parsedSummary.elevationGainMeters === 'number' && Number.isFinite(parsedSummary.elevationGainMeters)) {
        telElevationGain = parsedSummary.elevationGainMeters;
      }
      if (typeof parsedSummary.avgCadenceSpm === 'number' && Number.isFinite(parsedSummary.avgCadenceSpm)) {
        telAvgCadence = parsedSummary.avgCadenceSpm;
      }
      if (typeof parsedSummary.maxHrBpm === 'number' && Number.isFinite(parsedSummary.maxHrBpm)) {
        telMaxHr = parsedSummary.maxHrBpm;
      }
    }
  } catch {
    // ignore optional telemetry table error
  }

  const effectiveElevation = workoutRow.elevation_gain_meters ?? telElevationGain;
  const strideLengthMeters =
    workoutRow.distance_meters != null &&
    workoutRow.distance_meters >= 100 &&
    workoutRow.steps != null &&
    workoutRow.steps >= 100
      ? round2(workoutRow.distance_meters / workoutRow.steps)
      : null;

  return {
    distanceMeters: workoutRow.distance_meters != null ? round1(workoutRow.distance_meters) : null,
    paceSecPerKm: workoutRow.pace_sec_per_km,
    paceVsAvg90dPct,
    distanceVsAvg90dPct,
    elevationGainMeters: effectiveElevation != null ? round1(effectiveElevation) : null,
    steps: workoutRow.steps,
    cadenceAvgSpm: workoutRow.cadence_avg_spm ?? telAvgCadence,
    strideLengthMeters,
    avgHrBpm: workoutRow.avg_hr_bpm,
    maxHrBpm: workoutRow.max_hr_bpm ?? telMaxHr,
    activeZoneMinutes: workoutRow.active_zone_minutes,
    aerobicLoadScore,
    cardiacDriftPct,
    routePlaceLabel: workoutRow.route_place_label ?? telPlaceLabel,
    hasGpsTrack,
    hrZones,
  };
}
