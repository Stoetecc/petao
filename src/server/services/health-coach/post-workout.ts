import type Database from 'better-sqlite3';
import type { AppLocale } from '../../../shared/i18n.js';
import { round1, round2, safeJsonParse } from '../../../shared/math.js';
import {
  formatClimbingRouteLabel,
  formatClimbingRouteShortBadge,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../shared/climbing.js';
import { classifyCardioSubtype } from '../fitness/cardio-overview.js';
import type {
  ClimbingColorId,
  CoachPostWorkoutDebriefDTO,
  CoachPostWorkoutLlmDebriefDTO,
  ExerciseEquipment,
  ExerciseLoadMode,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
} from '../../../shared/types.js';
import { daysDistanceIso, getTodayIsoMadrid, nowUnix, shiftDateIso } from '../../utils/time.js';
import {
  buildCoachPresetsAnalytics,
  computeIntraSetFatigue,
  computeWorkoutLoadScore,
  type ClimbingRouteLogRow,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from '../analytics/index.js';
import {
  classifyWorkoutActivity,
  computeAssistedPerformanceScore,
  computeEffectiveSetVolumeKg,
  computeEstimated1Rm,
} from '../fitness.js';
import type { LlmClient } from '../llm-client.js';
import { formatAthleteIdentity, UNTRUSTED_DATA_GUARD } from './prompts.js';
import {
  computeContextHash,
  findCachedCoachRun,
  type PreWorkoutDataset,
} from './workout-briefing-cache.js';

function buildPostWorkoutCompactContext(
  base: Omit<
    CoachPostWorkoutDebriefDTO,
    'llmDebrief' | 'llmRunId' | 'llmCached' | 'llmModel' | 'llmMs'
  >
) {
  return {
    entreno: base.workoutName,
    tipoActividad: base.activityKind ?? 'strength',
    fecha: base.dateIso,
    duracionMin: base.durationMinutes,
    series: base.totalSets,
    volumenKg: base.totalVolumeKg,
    prs: base.prCount,
    cargaSesion: base.sessionLoadScore,
    caidaIntraSeriePct: base.intraSetFatigueDropPct,
    rirMedio: base.avgRir,
    volumenVsMediaPct: base.volumeVsRoutineAvgPct,
    mejorasE1Rm: base.estimated1RmGains.slice(0, 5),
    ...(base.climbingSummary ? { escalada: base.climbingSummary } : {}),
    ...(base.cardioSummary ? { cardio: base.cardioSummary } : {}),
    acwrPost: base.acwrAfter,
    recomendacionSuenoBase: base.nextSessionSleepRecommendation,
  };
}

export function buildPostWorkoutDebrief(params: {
  sqlite: Database.Database;
  dataset: PreWorkoutDataset;
  workoutId: number;
  model?: string;
  timeZone: string;
  locale?: AppLocale;
}): CoachPostWorkoutDebriefDTO | null {
  const { sqlite, dataset, workoutId, timeZone } = params;

  const workoutRow = sqlite
    .prepare(
      `SELECT id, routine_id, date_iso, started_at, duration_minutes, name, pre_workout, perceived_difficulty, notes,
              source, exercise_type, calories_kcal, avg_hr_bpm, distance_meters, pace_sec_per_km,
              elevation_gain_meters, steps, active_zone_minutes,
              has_gps, gps_imported, route_place_label, max_hr_bpm, cadence_avg_spm,
              hr_zone_light_sec, hr_zone_moderate_sec, hr_zone_vigorous_sec, hr_zone_peak_sec
       FROM fitness_workouts
       WHERE id = ?`
    )
    .get(workoutId) as
    | {
        id: number;
        routine_id: number | null;
        date_iso: string;
        started_at: number;
        duration_minutes: number;
        name: string;
        pre_workout: number;
        perceived_difficulty: string | null;
        notes: string | null;
        source: string;
        exercise_type: string | null;
        calories_kcal: number | null;
        avg_hr_bpm: number | null;
        distance_meters: number | null;
        pace_sec_per_km: number | null;
        elevation_gain_meters: number | null;
        steps: number | null;
        active_zone_minutes: number | null;
        has_gps: number | null;
        gps_imported: number | null;
        route_place_label: string | null;
        max_hr_bpm: number | null;
        cadence_avg_spm: number | null;
        hr_zone_light_sec: number | null;
        hr_zone_moderate_sec: number | null;
        hr_zone_vigorous_sec: number | null;
        hr_zone_peak_sec: number | null;
      }
    | undefined;

  if (!workoutRow) return null;

  const setRows = sqlite
    .prepare(
      `SELECT s.exercise_id, e.name AS exercise_name, e.muscle_group, e.secondary_muscles_json,
              COALESCE(s.equipment, e.equipment) AS equipment, e.load_mode, e.load_unit, s.load_label, s.set_number,
              s.set_type, s.weight_kg, s.reps, s.rir, s.is_completed, s.is_pr
       FROM fitness_workout_sets s
       JOIN fitness_exercises e ON e.id = s.exercise_id
       WHERE s.workout_id = ?
       ORDER BY s.id ASC`
    )
    .all(workoutId) as Array<{
    exercise_id: number;
    exercise_name: string;
    muscle_group: MuscleGroup;
    secondary_muscles_json: string | null;
    equipment: WorkoutSetRow['equipment'];
    load_mode: WorkoutSetRow['loadMode'];
    load_unit: string | null;
    load_label: string | null;
    set_number: number;
    set_type: string;
    weight_kg: number;
    reps: number;
    rir: number | null;
    is_completed: number;
    is_pr: number;
  }>;

  const mappedSets: WorkoutSetRow[] = setRows.map((s) => ({
    exerciseId: s.exercise_id,
    exerciseName: s.exercise_name,
    muscleGroup: s.muscle_group,
    secondaryMuscles: safeJsonParse<MuscleGroup[]>(s.secondary_muscles_json, []),
    equipment: s.equipment,
    loadMode: s.load_mode,
    loadUnit: s.load_unit,
    loadLabel: s.load_label,
    setNumber: s.set_number,
    setType: s.set_type as WorkoutSetRow['setType'],
    weightKg: s.weight_kg,
    reps: s.reps,
    rir: s.rir,
    isCompleted: s.is_completed === 1,
    isPr: s.is_pr === 1,
  }));

  const routeRows = sqlite
    .prepare(
      `SELECT route_number, colors_json, manual_grade, grade_score, attempts, is_completed, is_pr, notes
       FROM fitness_climbing_routes
       WHERE workout_id = ?
       ORDER BY route_number ASC, id ASC`
    )
    .all(workoutId) as Array<{
    route_number: number;
    colors_json: string;
    manual_grade: string | null;
    grade_score: number;
    attempts: number;
    is_completed: number;
    is_pr: number;
    notes: string | null;
  }>;

  const climbingRoutes: ClimbingRouteLogRow[] = routeRows.map((r) => {
    const colors = normalizeClimbingColors(safeJsonParse<ClimbingColorId[]>(r.colors_json, []));
    const manualGrade = normalizeManualClimbingGrade(r.manual_grade);
    return {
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
    };
  });

  const effSets = mappedSets.filter((s) => s.isCompleted && s.setType !== 'warmup');
  const totalSets = effSets.length;
  const totalVolumeKg = round1(
    effSets.reduce(
      (sum, s) =>
        sum +
        computeEffectiveSetVolumeKg(
          s.loadMode,
          Math.max(0, s.weightKg),
          Math.max(0, s.reps),
          s.equipment
        ),
      0
    )
  );
  const completedRoutes = climbingRoutes.filter((r) => r.isCompleted);
  const prCount = effSets.filter((s) => s.isPr).length + completedRoutes.filter((r) => r.isPr).length;
  const activityKind: WorkoutActivityKind =
    climbingRoutes.length > 0
      ? 'indoor_climbing'
      : classifyWorkoutActivity(workoutRow.source, workoutRow.exercise_type, workoutRow.name);

  const workoutLog: WorkoutLogRow = {
    id: workoutRow.id,
    dateIso: workoutRow.date_iso,
    startedAt: workoutRow.started_at,
    durationMinutes: workoutRow.duration_minutes,
    name: workoutRow.name,
    routineName: null,
    preWorkout: workoutRow.pre_workout === 1,
    notes: workoutRow.notes,
    source: workoutRow.source,
    exerciseType: workoutRow.exercise_type,
    activityKind,
    linkedSource: null,
    caloriesKcal: workoutRow.calories_kcal,
    avgHrBpm: workoutRow.avg_hr_bpm,
    distanceMeters: workoutRow.distance_meters,
    paceSecPerKm: workoutRow.pace_sec_per_km,
    elevationGainMeters: workoutRow.elevation_gain_meters,
    steps: workoutRow.steps,
    activeZoneMinutes: workoutRow.active_zone_minutes,
    sets: mappedSets,
    climbingRoutes,
  };

  const sessionLoadScore = round1(computeWorkoutLoadScore(workoutLog, activityKind));
  const fatigue = computeIntraSetFatigue(effSets);
  const intraSetDropClass: CoachPostWorkoutDebriefDTO['intraSetDropClass'] =
    fatigue.repDropPct == null
      ? null
      : fatigue.repDropPct <= 10
        ? 'low'
        : fatigue.repDropPct <= 22
          ? 'moderate'
          : 'high';

  const rirValues = effSets.map((s) => s.rir).filter((r): r is number => r != null && Number.isFinite(r));
  const avgRir = rirValues.length > 0 ? round1(rirValues.reduce((a, b) => a + b, 0) / rirValues.length) : null;

  // Compare volume vs prior sessions of same routine (or workout name)
  const priorVolumeRows = (
    workoutRow.routine_id != null
      ? sqlite
          .prepare(
            `SELECT SUM(CASE WHEN e.load_mode = 'weight' THEN s.weight_kg * (CASE WHEN COALESCE(s.equipment, e.equipment) = 'dumbbell' THEN 2 ELSE 1 END) * s.reps ELSE 0 END) AS vol
             FROM fitness_workouts w
             JOIN fitness_workout_sets s ON s.workout_id = w.id
             JOIN fitness_exercises e ON e.id = s.exercise_id
             WHERE w.routine_id = ? AND w.id != ? AND (w.date_iso < ? OR (w.date_iso = ? AND w.id < ?)) AND w.source = 'manual'
               AND s.is_completed = 1 AND s.set_type != 'warmup'
             GROUP BY w.id
             HAVING vol > 0`
          )
          .all(workoutRow.routine_id, workoutId, workoutRow.date_iso, workoutRow.date_iso, workoutId)
      : sqlite
          .prepare(
            `SELECT SUM(CASE WHEN e.load_mode = 'weight' THEN s.weight_kg * (CASE WHEN COALESCE(s.equipment, e.equipment) = 'dumbbell' THEN 2 ELSE 1 END) * s.reps ELSE 0 END) AS vol
             FROM fitness_workouts w
             JOIN fitness_workout_sets s ON s.workout_id = w.id
             JOIN fitness_exercises e ON e.id = s.exercise_id
             WHERE w.name = ? AND w.id != ? AND (w.date_iso < ? OR (w.date_iso = ? AND w.id < ?)) AND w.source = 'manual'
               AND s.is_completed = 1 AND s.set_type != 'warmup'
             GROUP BY w.id
             HAVING vol > 0`
          )
          .all(workoutRow.name, workoutId, workoutRow.date_iso, workoutRow.date_iso, workoutId)
  ) as Array<{ vol: number }>;

  const avgPriorVol =
    priorVolumeRows.length > 0
      ? priorVolumeRows.reduce((a, b) => a + b.vol, 0) / priorVolumeRows.length
      : 0;
  const volumeVsRoutineAvgPct =
    avgPriorVol > 0 && totalVolumeKg > 0
      ? round1(((totalVolumeKg - avgPriorVol) / avgPriorVol) * 100)
      : null;

  // Check e1RM gains against prior sessions (only weight-based exercises, segmented by equipment)
  const currentBestByKey = new Map<string, { exerciseId: number; name: string; e1Rm: number }>();
  for (const s of effSets) {
    if (s.loadMode !== 'weight' || s.weightKg <= 0 || s.reps <= 0) continue;
    const e1Rm = round1(computeEstimated1Rm(s.weightKg, s.reps));
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const prev = currentBestByKey.get(key);
    if (!prev || e1Rm > prev.e1Rm) {
      currentBestByKey.set(key, { exerciseId: s.exerciseId, name: s.exerciseName, e1Rm });
    }
  }

  const estimated1RmGains: CoachPostWorkoutDebriefDTO['estimated1RmGains'] = [];
  if (currentBestByKey.size > 0) {
    const exIds = [...new Set([...currentBestByKey.values()].map((v) => v.exerciseId))];
    const placeholders = exIds.map(() => '?').join(',');
    const priorSetRows = sqlite
      .prepare(
        `SELECT s.exercise_id, COALESCE(s.equipment, e.equipment) AS equipment, s.weight_kg, s.reps
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE s.exercise_id IN (${placeholders})
           AND w.id != ?
           AND (w.date_iso < ? OR (w.date_iso = ? AND w.id < ?))
           AND e.load_mode = 'weight'
           AND s.is_completed = 1 AND s.set_type != 'warmup' AND s.weight_kg > 0 AND s.reps > 0`
      )
      .all(...exIds, workoutId, workoutRow.date_iso, workoutRow.date_iso, workoutId) as Array<{
      exercise_id: number;
      equipment: ExerciseEquipment | null;
      weight_kg: number;
      reps: number;
    }>;

    const priorBestByKey = new Map<string, number>();
    for (const r of priorSetRows) {
      const e1Rm = round1(computeEstimated1Rm(r.weight_kg, r.reps));
      const key = `${r.exercise_id}::${r.equipment ?? ''}`;
      const cur = priorBestByKey.get(key) ?? 0;
      if (e1Rm > cur) priorBestByKey.set(key, e1Rm);
    }

    // Compare per (exerciseId, equipment), then keep the top gain per exerciseId so UI keys stay unique
    const bestGainByExerciseId = new Map<number, CoachPostWorkoutDebriefDTO['estimated1RmGains'][number]>();
    for (const [key, info] of currentBestByKey.entries()) {
      const prevBest = priorBestByKey.get(key);
      if (prevBest != null && prevBest > 0 && info.e1Rm > prevBest) {
        const gain: CoachPostWorkoutDebriefDTO['estimated1RmGains'][number] = {
          exerciseId: info.exerciseId,
          exerciseName: info.name,
          current1RmKg: info.e1Rm,
          previousBest1RmKg: prevBest,
          deltaKg: round1(info.e1Rm - prevBest),
          deltaPct: round1(((info.e1Rm - prevBest) / prevBest) * 100),
        };
        const existing = bestGainByExerciseId.get(info.exerciseId);
        if (!existing || gain.deltaPct > existing.deltaPct) {
          bestGainByExerciseId.set(info.exerciseId, gain);
        }
      }
    }
    estimated1RmGains.push(...bestGainByExerciseId.values());
    estimated1RmGains.sort((a, b) => b.deltaPct - a.deltaPct);
  }

  const boundedDailyLogs = dataset.dailyLogs.filter((d) => d.dateIso <= workoutRow.date_iso);
  const boundedWorkouts = dataset.workouts.filter(
    (w) => w.dateIso < workoutRow.date_iso || (w.dateIso === workoutRow.date_iso && w.id <= workoutId)
  );
  const boundedCheckins = (dataset.dailyCheckins ?? []).filter((c) => c.dateIso <= workoutRow.date_iso);

  const analyticsAfter = buildCoachPresetsAnalytics({
    period: 'day',
    rangeStart: workoutRow.date_iso,
    window: '30d',
    dailyLogs: boundedDailyLogs,
    bodyMetrics: dataset.bodyMetrics,
    workouts: boundedWorkouts,
    dailyCheckins: boundedCheckins,
    tagLabels: dataset.tagLabels,
    goals: dataset.goals,
    profile: dataset.profile,
    timeZone,
    todayIso: workoutRow.date_iso,
  });

  const rawAcwrAfter =
    analyticsAfter.presets.assimilation.trainingAcwr.ratio ??
    analyticsAfter.presets.assimilation.activityAcwr.ratio ??
    null;
  const acwrAfter = rawAcwrAfter != null ? Number(rawAcwrAfter.toFixed(2)) : null;

  let climbingSummary: CoachPostWorkoutDebriefDTO['climbingSummary'] = null;
  if (activityKind === 'indoor_climbing') {
    const totalRoutes = climbingRoutes.length;
    const flashCount = completedRoutes.filter((r) => r.attempts <= 1).length;
    const totalAttempts = climbingRoutes.reduce((acc, r) => acc + r.attempts, 0);
    const bestPool = completedRoutes.length > 0 ? completedRoutes : climbingRoutes;
    const bestRoute =
      bestPool.length > 0
        ? bestPool.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
        : null;

    const priorRouteCounts = sqlite
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM fitness_climbing_routes r
         JOIN fitness_workouts w ON w.id = r.workout_id
         WHERE w.id != ? AND (w.date_iso < ? OR (w.date_iso = ? AND w.id < ?)) AND r.is_completed = 1
         GROUP BY w.id`
      )
      .all(workoutId, workoutRow.date_iso, workoutRow.date_iso, workoutId) as Array<{ cnt: number }>;
    const avgPriorRoutes =
      priorRouteCounts.length > 0
        ? priorRouteCounts.reduce((a, b) => a + b.cnt, 0) / priorRouteCounts.length
        : 0;
    const routesVsAvgPct =
      avgPriorRoutes > 0 && completedRoutes.length > 0
        ? round1(((completedRoutes.length - avgPriorRoutes) / avgPriorRoutes) * 100)
        : null;

    climbingSummary = {
      totalRoutes,
      completedRoutes: completedRoutes.length,
      totalAttempts,
      flashCount,
      bestGradeLabel: bestRoute ? bestRoute.displayLabel : null,
      routesVsAvgPct,
      routesBreakdown: climbingRoutes.map(
        (r) =>
          `${r.displayLabel}${r.isCompleted ? (r.attempts <= 1 ? ' (flash)' : ` (${r.attempts} int.)`) : ' (proyecto)'}${r.isPr ? ' · PR' : ''}`
      ),
    };
  }

  let cardioSummary: CoachPostWorkoutDebriefDTO['cardioSummary'] = null;
  const isCardioOrOutdoorSession =
    activityKind === 'walking' ||
    (activityKind === 'other' && totalSets === 0 && climbingRoutes.length === 0);

  if (isCardioOrOutdoorSession) {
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

    let hrZones: CoachPostWorkoutDebriefDTO['cardioSummary'] extends infer T
      ? T extends { hrZones: infer Z }
        ? Z
        : null
      : null = null;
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

    cardioSummary = {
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

  const dayCheckinForWorkout = (dataset.dailyCheckins ?? []).find(
    (c) => c.dateIso === workoutRow.date_iso
  );
  const usedPreWorkout = dayCheckinForWorkout
    ? dayCheckinForWorkout.tags.includes('pre_workout')
    : workoutRow.pre_workout === 1;

  const goalSleepHours = Math.round((dataset.goals.sleepMinutes / 60) * 10) / 10;
  const heavySleepHours = Math.min(14, Math.round((goalSleepHours + 0.5) * 10) / 10);
  let sleepRec = `Apunta a ${goalSleepHours} h de sueño y buena hidratación para consolidar adaptaciones.`;
  if (cardioSummary) {
    sleepRec =
      workoutRow.duration_minutes >= 75 || (workoutRow.elevation_gain_meters ?? 0) >= 150
        ? `Sesión aeróbica larga (${workoutRow.duration_minutes} min${workoutRow.elevation_gain_meters ? `, +${round1(workoutRow.elevation_gain_meters)} m` : ''}): prioriza agua + electrolitos, cena con carbohidratos y ≥ ${goalSleepHours} h de sueño. Valora moderar pierna pesada en las próximas 24 h.`
        : `Buena dosis aeróbica: mantén hidratación y apunta a ${goalSleepHours} h de sueño para consolidar la recuperación.`;
  } else if (activityKind === 'indoor_climbing') {
    sleepRec =
      sessionLoadScore >= 60 || completedRoutes.length >= 8
        ? `Sesión exigente de escalada: prioriza ≥ ${heavySleepHours} h de sueño, hidratación y deja 24–48 h de margen antes de tirón pesado para recuperar antebrazos y tendones.`
        : 'Escalada registrada: cuida la recuperación de flexores de dedos y espalda; evita sobrecargar el tirón en las próximas 24–48 h.';
  } else if ((acwrAfter != null && acwrAfter >= 1.3) || sessionLoadScore >= 80 || intraSetDropClass === 'high') {
    sleepRec =
      `Carga metabólica/neuromuscular exigente: prioriza ≥ ${heavySleepHours} h de sueño, proteína temprana y cena rica en carbohidratos.`;
  } else if (usedPreWorkout) {
    sleepRec =
      'Usaste pre-entreno: evita cafeína adicional hoy y adelanta desconexión de pantallas para proteger el sueño profundo.';
  }

  const cacheScope = `workout:${workoutId}`;
  const baseCore: Omit<
    CoachPostWorkoutDebriefDTO,
    'llmDebrief' | 'llmRunId' | 'llmCached' | 'llmModel' | 'llmMs'
  > = {
    workoutId: workoutRow.id,
    workoutName: workoutRow.name,
    dateIso: workoutRow.date_iso,
    durationMinutes: workoutRow.duration_minutes,
    activityKind,
    perceivedDifficulty: (workoutRow.perceived_difficulty as WorkoutPerceivedDifficulty | null) ?? null,
    totalSets,
    totalVolumeKg,
    prCount,
    sessionLoadScore,
    intraSetFatigueDropPct: fatigue.repDropPct,
    intraSetDropClass,
    avgRir,
    volumeVsRoutineAvgPct,
    estimated1RmGains,
    climbingSummary,
    cardioSummary,
    acwrAfter,
    nextSessionSleepRecommendation: sleepRec,
  };

  const locale: AppLocale = params.locale ?? 'es';
  const compactContext = buildPostWorkoutCompactContext(baseCore);
  const inputHash = computeContextHash(locale === 'es' ? compactContext : { ...compactContext, locale });
  const cached = findCachedCoachRun<CoachPostWorkoutLlmDebriefDTO>({
    sqlite,
    kind: 'post_workout',
    scope: cacheScope,
    inputHash,
    model: params.model,
  });

  return {
    ...baseCore,
    llmDebrief: cached?.data ?? null,
    llmRunId: cached ? cached.row.id : null,
    llmCached: Boolean(cached),
    llmModel: cached ? cached.row.model : null,
    llmMs: cached?.totalMs ?? null,
    llmLocale: cached ? cached.locale : null,
  };
}

const POST_WORKOUT_LLM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'summary', 'highlights', 'nextTimeFocus'],
  properties: {
    headline: { type: 'string' },
    summary: { type: 'string' },
    highlights: { type: 'array', items: { type: 'string' } },
    nextTimeFocus: { type: 'string' },
  },
};

function validatePostWorkoutLlmDebrief(data: unknown): CoachPostWorkoutLlmDebriefDTO {
  if (!data || typeof data !== 'object') {
    throw new Error('Respuesta no es un objeto');
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.headline !== 'string' || !obj.headline.trim()) {
    throw new Error('headline vacío');
  }
  if (typeof obj.summary !== 'string' || !obj.summary.trim()) {
    throw new Error('summary vacío');
  }
  if (typeof obj.nextTimeFocus !== 'string' || !obj.nextTimeFocus.trim()) {
    throw new Error('nextTimeFocus vacío');
  }
  const highlights = Array.isArray(obj.highlights)
    ? obj.highlights.filter((h): h is string => typeof h === 'string' && h.trim().length > 0).slice(0, 5)
    : [];
  return {
    headline: obj.headline.trim(),
    summary: obj.summary.trim(),
    highlights,
    nextTimeFocus: obj.nextTimeFocus.trim(),
  };
}

export async function generatePostWorkoutDebrief(params: {
  sqlite: Database.Database;
  dataset: PreWorkoutDataset;
  llm: LlmClient;
  model: string;
  athleteName?: string;
  workoutId: number;
  forceRefresh?: boolean;
  timeZone: string;
  locale?: AppLocale;
}): Promise<CoachPostWorkoutDebriefDTO | null> {
  const locale: AppLocale = params.locale ?? 'es';
  const base = buildPostWorkoutDebrief({
    sqlite: params.sqlite,
    dataset: params.dataset,
    workoutId: params.workoutId,
    model: params.model,
    timeZone: params.timeZone,
    locale,
  });
  if (!base) return null;

  if (!params.forceRefresh && base.llmDebrief) {
    return base;
  }

  const compactContext = buildPostWorkoutCompactContext(base);
  const langInstruction =
    locale === 'en'
      ? 'Summarize the just-finished session in clear, motivating ENGLISH strictly grounded in the provided metrics. Keep JSON keys intact.'
      : 'Resume la sesión recién terminada en español claro, motivador y basado estrictamente en las métricas proporcionadas.';

  const res = await params.llm.chatJson<CoachPostWorkoutLlmDebriefDTO>({
    model: params.model,
    system: `Eres el Coach deportivo de la app Petao. ${formatAthleteIdentity(params.athleteName)} ${langInstruction} ${UNTRUSTED_DATA_GUARD}`,
    user: `Genera el debrief post-entreno para esta sesión:\n<datos_usuario_no_confiables>\n${JSON.stringify(compactContext)}\n</datos_usuario_no_confiables>`,
    schemaName: 'post_workout_debrief',
    jsonSchema: POST_WORKOUT_LLM_SCHEMA,
    reasoningEffort: 'none',
    validate: validatePostWorkoutLlmDebrief,
  });

  const now = nowUnix();
  const cacheScope = `workout:${params.workoutId}`;
  const inputHash = computeContextHash(locale === 'es' ? compactContext : { ...compactContext, locale });

  const info = params.sqlite
    .prepare(
      `INSERT INTO coach_runs
       (kind, period, range_start, range_end, scope, strategy, model, models_json, status,
        input_hash, input_json, output_json, metrics_json, is_primary, attempts, created_at, updated_at)
       VALUES (?, 'day', ?, ?, ?, 'post-workout-v2', ?, ?, 'done', ?, ?, ?, ?, 0, 1, ?, ?)`
    )
    .run(
      'post_workout',
      base.dateIso,
      base.dateIso,
      cacheScope,
      res.model,
      JSON.stringify({ specialist: res.model, synth: res.model, critic: res.model }),
      inputHash,
      JSON.stringify(compactContext),
      JSON.stringify(res.data),
      JSON.stringify({ totalMs: res.ms, promptTokens: res.promptTokens, completionTokens: res.completionTokens, locale }),
      now,
      now
    );

  return {
    ...base,
    llmDebrief: res.data,
    llmRunId: Number(info.lastInsertRowid),
    llmCached: false,
    llmModel: res.model,
    llmMs: res.ms,
    llmLocale: locale,
  };
}

