import type Database from 'better-sqlite3';
import { getLocalizedClimbingColorLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { CLIMBING_COLOR_IDS, CLIMBING_LEVEL_BY_ID } from '../../../../shared/climbing.js';
import type { MuscleSubgroup } from '../../../../shared/muscle-taxonomy.js';
import type {
  AnnualWrappedMovementPatternId,
  AnnualWrappedPayloadDTO,
  ClimbingColorId,
  MuscleGroup,
  WorkoutActivityKind,
  WorkoutPerceivedDifficulty,
} from '../../../../shared/types.js';
import { getIsoWeekKey, getLocalDatePartsInTz, shiftDateIso } from '../../../utils/time.js';
import type { HealthDailyRow, WorkoutLogRow } from '../../analytics/health-features.js';
import { loadDailyCheckinRows, loadTagLabelMap } from '../../checkins.js';
import { isCardioOrRouteWorkout } from '../../fitness/cardio-overview.js';
import {
  classifyWorkoutActivity,
  computeEffectiveSetVolumeKg,
  computeTotalSystemEstimated1Rm,
  round1,
} from '../../fitness/shared.js';
import { sanitizeUntrustedPromptText } from '../../health-coach/prompts.js';
import type { WrappedCardioWorkoutInput } from '../cardio-routes.js';
import { aggregateAnnualHealthAndHabits } from '../health-habits-aggregator.js';
import {
  avgOf,
  formatMonthLabel,
  formatTimeEquivalence,
  formatTonnageEquivalence,
  formatVerticalEquivalence,
  getEquipmentLabel,
  getMonthShortName,
  getTimeSlotLabel,
  getWeekdayName,
} from '../helpers.js';
import {
  buildAnatomySummary,
  buildAnnualAnecdotes,
  computeConsolidatedE1RmGain,
  type AnnualWrappedAnecdotes,
} from './anatomy-and-anecdotes.js';
import { computeWrappedYearOverYear, loadWrappedWorkoutsWithDetails } from './workout-loader.js';

export type { AnnualWrappedAnecdotes };

const VALID_PERCEIVED_DIFFICULTIES = new Set<WorkoutPerceivedDifficulty>([
  'easy',
  'just_right',
  'hard',
  'max_effort',
]);

export interface MusicCandidateWorkout {
  id: number;
  name: string;
  startedAt: number;
  finishedAt: number | null;
  durationMinutes: number;
  hasPr: boolean;
  prLabel: string;
}

export interface ExactPrMoment {
  id: string;
  at: number;
  label: string;
}

export interface CoreWrappedAggregation {
  totalWorkouts: number;
  strengthSessions: number;
  climbingSessions: number;
  cardioSessions: number;
  otherSessions: number;
  h1Workouts: number;
  h2Workouts: number;
  activeDays: number;
  totalMinutes: number;
  totalHours: number;
  strengthMinutes: number;
  climbingMinutes: number;
  cardioMinutes: number;
  timeEquivalenceLabel: string;
  weeksMeetingGoal: number;
  activeSpanWeeks: number;
  bestWeeklyStreak: number;
  firstActiveMonth: number | null;
  favoriteWeekday: string | null;
  favoriteTimeSlot: string | null;
  peakMonth: { month: number; monthLabel: string; workouts: number } | null;
  monthlyWorkouts: Array<{ month: number; label: string; workouts: number }>;
  yearOverYear: AnnualWrappedPayloadDTO['overview']['yearOverYear'];
  topRoutine: { name: string; count: number } | null;
  walkingSessions: number;
  walkingKm: number;
  perceivedDifficulty: NonNullable<AnnualWrappedPayloadDTO['overview']['perceivedDifficulty']> | null;
  totalVolumeKg: number;
  volumeTons: number;
  equivalenceLabel: string;
  totalSets: number;
  totalStrengthPrs: number;
  uniqueExercisesCount: number;
  topExercise: { name: string; setsCount: number; volumeKg: number } | null;
  biggestE1RmGain: AnnualWrappedPayloadDTO['strength']['biggestE1RmGain'];
  avgRir: number | null;
  failureOrDropSets: number;
  preWorkoutSessions: number;
  preWorkoutPct: number | null;
  favoriteEquipment: { id: string; label: string; setsCount: number } | null;
  avgWorkoutHrBpm: number | null;
  totalWorkoutCaloriesKcal: number;
  totalEffectiveMuscleSets: number;
  sessionsWithSets: number;
  topGroups: AnnualWrappedPayloadDTO['anatomy']['topGroups'];
  movementPatterns: NonNullable<AnnualWrappedPayloadDTO['anatomy']['movementPatterns']>;
  neglectedGroup: AnnualWrappedPayloadDTO['anatomy']['neglectedGroup'];
  topSubgroups: NonNullable<AnnualWrappedPayloadDTO['anatomy']['topSubgroups']>;
  neglectedEssentialSubgroup: AnnualWrappedPayloadDTO['anatomy']['neglectedEssentialSubgroup'];
  cardioWorkouts: WrappedCardioWorkoutInput[];
  totalRoutes: number;
  completedRoutes: number;
  sendRatePct: number | null;
  flashCount: number;
  flashRatePct: number | null;
  totalAttempts: number;
  climbPrCount: number;
  bestGradeLabel: string | null;
  verticalMetersEst: number;
  verticalEquivalence: string;
  colorBreakdown: AnnualWrappedPayloadDTO['climbing']['colorBreakdown'];
  nemesisRoute: AnnualWrappedPayloadDTO['climbing']['nemesisRoute'];
  healthLogsForAnalytics: HealthDailyRow[];
  health: AnnualWrappedPayloadDTO['health'];
  checkinDays: number;
  habitsAndBody: AnnualWrappedPayloadDTO['habitsAndBody'];
  tagLabels: Record<string, string>;
  musicCandidateWorkouts: MusicCandidateWorkout[];
  exactPrMoments: ExactPrMoment[];
  anecdotes: AnnualWrappedAnecdotes;
}

export function aggregateCoreWrappedData(
  sqlite: Database.Database,
  params: {
    year: number;
    timeZone: string;
    weeklyGoal: number;
    healthModuleEnabled: boolean;
    locale?: AppLocale;
    cutoffMmDd?: string | null;
    isPreview?: boolean;
    nowUnixSec?: number;
  }
): CoreWrappedAggregation {
  const {
    year,
    timeZone,
    weeklyGoal,
    healthModuleEnabled,
    locale = 'es',
    cutoffMmDd = null,
    isPreview = false,
    nowUnixSec,
  } = params;
  const yearStart = `${year}-01-01`;
  const yearEnd = `${year}-12-31`;

  const { workoutRows, setsByWorkout, routesByWorkout } = loadWrappedWorkoutsWithDetails(
    sqlite,
    yearStart,
    yearEnd,
    locale
  );
  const checkins = loadDailyCheckinRows(sqlite, yearStart, yearEnd);
  const tagLabels = loadTagLabelMap(sqlite);
  const preWorkoutCheckinDates = new Set(
    checkins.filter((c) => c.tags.includes('pre_workout')).map((c) => c.dateIso)
  );
  const discomfortDaysByZone = new Map<string, number>();
  for (const c of checkins) {
    for (const [zoneId, sev] of Object.entries(c.discomforts)) {
      if (sev != null && sev > 0) {
        discomfortDaysByZone.set(zoneId, (discomfortDaysByZone.get(zoneId) ?? 0) + 1);
      }
    }
  }

  const gpsWorkoutIds = new Set<number>();
  const potentialCardioIds = workoutRows
    .filter((w) => (setsByWorkout.get(w.id)?.length ?? 0) === 0 && (routesByWorkout.get(w.id)?.length ?? 0) === 0)
    .map((w) => w.id);
  for (let i = 0; i < potentialCardioIds.length; i += 400) {
    const slice = potentialCardioIds.slice(i, i + 400);
    const placeholders = slice.map(() => '?').join(',');
    const rows = sqlite
      .prepare(
        `SELECT workout_id FROM fitness_workout_telemetry
         WHERE workout_id IN (${placeholders}) AND has_gps_track = 1`
      )
      .all(...slice) as Array<{ workout_id: number }>;
    for (const r of rows) gpsWorkoutIds.add(r.workout_id);
  }

  const activeDaySet = new Set<string>();
  const weekdayCounts = new Array<number>(7).fill(0);
  const timeSlotCounts = new Map<string, number>();
  const monthCounts = new Map<string, number>();
  const weekWorkoutCounts = new Map<string, number>();

  let strengthSessions = 0;
  let climbingSessions = 0;
  let cardioSessions = 0;
  let otherSessions = 0;
  let h1Workouts = 0;
  let h2Workouts = 0;
  let walkingSessions = 0;
  let walkingDistanceM = 0;
  let totalMinutes = 0;
  let strengthMinutes = 0;
  let climbingMinutes = 0;
  let cardioMinutes = 0;
  let sessionsWithSets = 0;
  let preWorkoutSessions = 0;
  const routineCounts = new Map<string, number>();
  const workoutHrVals: number[] = [];
  let totalWorkoutCaloriesKcal = 0;
  const perceivedCounts: Partial<Record<WorkoutPerceivedDifficulty, number>> = {};
  let perceivedTotal = 0;

  let totalVolumeKg = 0;
  let totalSets = 0;
  let totalStrengthPrs = 0;
  const rirVals: number[] = [];
  let failureOrDropSets = 0;
  const equipmentCounts = new Map<string, number>();

  const exerciseAgg = new Map<string, { name: string; setsCount: number; volumeKg: number }>();
  const exerciseTimeline = new Map<
    string,
    { name: string; points: Array<{ dateIso: string; e1rm: number }> }
  >();
  const muscleEffectiveSets = new Map<MuscleGroup, number>();
  const subgroupEffectiveSets = new Map<MuscleSubgroup, number>();
  const patternEffectiveSets: Record<AnnualWrappedMovementPatternId, number> = {
    push: 0,
    pull: 0,
    knee: 0,
    hinge: 0,
    core: 0,
  };

  let totalRoutes = 0;
  let completedRoutes = 0;
  let flashCount = 0;
  let totalAttempts = 0;
  let climbPrCount = 0;
  let bestClimbScore = 0;
  let bestGradeLabel: string | null = null;
  const colorStats = new Map<ClimbingColorId, { count: number; completedCount: number }>();
  let nemesisRoute: { label: string; attempts: number; dateIso: string; isCompleted: boolean } | null = null;
  let nemesisProjectRoute: { label: string; attempts: number; dateIso: string; isCompleted: boolean } | null = null;

  let longestSessionRow: AnnualWrappedAnecdotes['longestSession'] = null;
  let shortestSessionRow: { name: string; dateIso: string; minutes: number; id: number } | null = null;
  const rawWorkoutNotes: Array<{ dateIso: string; workout: string; note: string }> = [];
  const prsForAnecdotes: Array<{ dateIso: string; text: string }> = [];

  const musicCandidateWorkouts: MusicCandidateWorkout[] = [];
  const exactPrMoments: ExactPrMoment[] = [];
  const hydratedWorkoutsForAnalytics: WorkoutLogRow[] = [];
  const cardioWorkouts: WrappedCardioWorkoutInput[] = [];

  const addPatternForMuscle = (mg: MuscleGroup, subgroup: MuscleSubgroup | null, weight: number) => {
    if (mg === 'chest' || mg === 'triceps') patternEffectiveSets.push += weight;
    else if (mg === 'shoulders') {
      if (subgroup === 'shoulders_rear') patternEffectiveSets.pull += weight;
      else patternEffectiveSets.push += weight;
    } else if (mg === 'back') {
      if (subgroup === 'back_erectors') patternEffectiveSets.hinge += weight;
      else patternEffectiveSets.pull += weight;
    } else if (mg === 'biceps' || mg === 'forearms') patternEffectiveSets.pull += weight;
    else if (mg === 'quads' || mg === 'calves') patternEffectiveSets.knee += weight;
    else if (mg === 'hamstrings' || mg === 'glutes') patternEffectiveSets.hinge += weight;
    else if (mg === 'core') patternEffectiveSets.core += weight;
  };

  for (const w of workoutRows) {
    const sets = setsByWorkout.get(w.id) ?? [];
    const routes = routesByWorkout.get(w.id) ?? [];
    const kind: WorkoutActivityKind =
      routes.length > 0 ? 'indoor_climbing' : classifyWorkoutActivity(w.source, w.exercise_type, w.name);
    const usedPreWorkout = w.pre_workout === 1 || preWorkoutCheckinDates.has(w.date_iso);

    hydratedWorkoutsForAnalytics.push({
      id: w.id,
      dateIso: w.date_iso,
      startedAt: w.started_at,
      durationMinutes: w.duration_minutes,
      name: w.name,
      routineId: w.routine_id,
      routineName: w.routine_name,
      preWorkout: usedPreWorkout,
      notes: w.notes,
      source: w.source,
      exerciseType: w.exercise_type,
      activityKind: kind,
      linkedSource: w.linked_source,
      caloriesKcal: w.calories_kcal,
      avgHrBpm: w.avg_hr_bpm,
      activeZoneMinutes: w.active_zone_minutes,
      sets,
      climbingRoutes: routes,
    });

    cardioWorkouts.push({
      id: w.id,
      name: w.name,
      date_iso: w.date_iso,
      duration_minutes: w.duration_minutes,
      source: w.source,
      exercise_type: w.exercise_type,
      avg_hr_bpm: w.avg_hr_bpm,
      distance_meters: w.distance_meters,
      elevation_gain_meters: w.elevation_gain_meters,
      activityKind: kind,
      setsCount: sets.length,
      routesCount: routes.length,
    });

    if (kind === 'walking') {
      walkingSessions += 1;
      if (w.distance_meters != null && w.distance_meters > 0) walkingDistanceM += w.distance_meters;
      continue;
    }

    activeDaySet.add(w.date_iso);
    totalMinutes += Math.max(0, w.duration_minutes);
    if (usedPreWorkout) preWorkoutSessions += 1;

    if (w.duration_minutes > 0) {
      if (!longestSessionRow || w.duration_minutes > longestSessionRow.minutes) {
        longestSessionRow = { name: w.name, dateIso: w.date_iso, minutes: w.duration_minutes, preWorkout: usedPreWorkout };
      }
      if (!shortestSessionRow || w.duration_minutes < shortestSessionRow.minutes) {
        shortestSessionRow = { name: w.name, dateIso: w.date_iso, minutes: w.duration_minutes, id: w.id };
      }
    }
    if (w.notes?.trim()) {
      const cleanNote = sanitizeUntrustedPromptText(w.notes, 140) ?? '';
      if (cleanNote) {
        rawWorkoutNotes.push({
          dateIso: w.date_iso,
          workout: sanitizeUntrustedPromptText(w.name, 100) ?? w.name,
          note: cleanNote,
        });
      }
    }
    if (w.perceived_difficulty && VALID_PERCEIVED_DIFFICULTIES.has(w.perceived_difficulty as WorkoutPerceivedDifficulty)) {
      const pd = w.perceived_difficulty as WorkoutPerceivedDifficulty;
      perceivedCounts[pd] = (perceivedCounts[pd] ?? 0) + 1;
      perceivedTotal += 1;
    }
    if (w.routine_name?.trim()) {
      const rName = w.routine_name.trim();
      routineCounts.set(rName, (routineCounts.get(rName) ?? 0) + 1);
    }
    if (w.avg_hr_bpm != null && w.avg_hr_bpm > 0) workoutHrVals.push(w.avg_hr_bpm);
    if (w.calories_kcal != null && w.calories_kcal > 0) totalWorkoutCaloriesKcal += w.calories_kcal;

    const parts = getLocalDatePartsInTz(w.started_at, timeZone);
    weekdayCounts[parts.weekday] = (weekdayCounts[parts.weekday] ?? 0) + 1;
    const slot = getTimeSlotLabel(parts.hour, locale);
    timeSlotCounts.set(slot, (timeSlotCounts.get(slot) ?? 0) + 1);
    const monthKey = w.date_iso.slice(0, 7);
    if (Number(w.date_iso.slice(5, 7)) <= 6) h1Workouts += 1;
    else h2Workouts += 1;
    monthCounts.set(monthKey, (monthCounts.get(monthKey) ?? 0) + 1);
    const wkKey = getIsoWeekKey(w.date_iso);
    weekWorkoutCounts.set(wkKey, (weekWorkoutCounts.get(wkKey) ?? 0) + 1);

    const isCardioSession = isCardioOrRouteWorkout({
      activityKind: kind,
      distanceMeters: w.distance_meters,
      totalSets: sets.length,
      totalRoutes: routes.length,
      hasGps: gpsWorkoutIds.has(w.id),
    });
    const durMin = Math.max(0, w.duration_minutes);
    if (kind === 'indoor_climbing') {
      climbingSessions += 1;
      climbingMinutes += durMin;
    } else if (kind === 'strength' || sets.length > 0) {
      strengthSessions += 1;
      strengthMinutes += durMin;
    } else if (isCardioSession) {
      cardioSessions += 1;
      cardioMinutes += durMin;
    } else {
      otherSessions += 1;
    }

    const effectiveSets = sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    if (effectiveSets.length > 0) sessionsWithSets += 1;
    totalSets += effectiveSets.length;
    const sessionStrengthPrs = effectiveSets.filter((s) => s.isPr).length;
    totalStrengthPrs += sessionStrengthPrs;

    let firstSessionPrLabel: string | null = null;
    const sessionBestByEx = new Map<string, { name: string; e1rm: number }>();
    for (const s of effectiveSets) {
      const vol = computeEffectiveSetVolumeKg(s.loadMode, s.weightKg, s.reps, s.equipment, s.exerciseName);
      totalVolumeKg += vol;
      const exKey = `${s.exerciseId}`;
      const curEx = exerciseAgg.get(exKey) ?? { name: s.exerciseName, setsCount: 0, volumeKg: 0 };
      curEx.setsCount += 1;
      curEx.volumeKg += vol;
      exerciseAgg.set(exKey, curEx);

      if (s.rir != null && Number.isFinite(s.rir) && s.rir >= 0) rirVals.push(s.rir);
      if (s.setType === 'failure' || s.setType === 'dropset') failureOrDropSets += 1;
      if (s.equipment) equipmentCounts.set(s.equipment, (equipmentCounts.get(s.equipment) ?? 0) + 1);

      muscleEffectiveSets.set(s.muscleGroup, (muscleEffectiveSets.get(s.muscleGroup) ?? 0) + 1);
      addPatternForMuscle(s.muscleGroup, s.primarySubgroup, 1);
      for (const sec of s.secondaryMuscles ?? []) {
        if (sec !== s.muscleGroup) {
          muscleEffectiveSets.set(sec, (muscleEffectiveSets.get(sec) ?? 0) + 0.5);
          addPatternForMuscle(sec, null, 0.5);
        }
      }
      if (s.primarySubgroup) {
        subgroupEffectiveSets.set(s.primarySubgroup, (subgroupEffectiveSets.get(s.primarySubgroup) ?? 0) + 1);
      }
      for (const secSub of s.secondarySubgroups) {
        if (secSub !== s.primarySubgroup) {
          subgroupEffectiveSets.set(secSub, (subgroupEffectiveSets.get(secSub) ?? 0) + 0.5);
        }
      }
      if (s.loadMode === 'weight' && s.weightKg > 0 && s.reps > 0) {
        const e1rm = computeTotalSystemEstimated1Rm(s.weightKg, s.reps, s.equipment, s.exerciseName);
        const tlExKey = `${s.exerciseId}::${s.equipment ?? 'none'}`;
        const prevExBest = sessionBestByEx.get(tlExKey);
        if (!prevExBest || e1rm > prevExBest.e1rm) sessionBestByEx.set(tlExKey, { name: s.exerciseName, e1rm });
      }
      if (s.isPr) {
        const prText = `${s.exerciseName} (${s.weightKg} kg × ${s.reps})`;
        if (!firstSessionPrLabel) firstSessionPrLabel = prText;
        prsForAnecdotes.push({ dateIso: w.date_iso, text: `${w.date_iso}: ${prText}` });
        if (s.completedAt != null) exactPrMoments.push({ id: `prset:${s.id}`, at: s.completedAt, label: prText });
      }
    }
    for (const [exKey, info] of sessionBestByEx) {
      const tl = exerciseTimeline.get(exKey);
      if (!tl) exerciseTimeline.set(exKey, { name: info.name, points: [{ dateIso: w.date_iso, e1rm: info.e1rm }] });
      else tl.points.push({ dateIso: w.date_iso, e1rm: info.e1rm });
    }

    let sessionClimbPrs = 0;
    for (const r of routes) {
      totalRoutes += 1;
      totalAttempts += r.attempts;
      if (r.isCompleted) {
        completedRoutes += 1;
        if (r.attempts <= 1) flashCount += 1;
        if (r.isPr) {
          climbPrCount += 1;
          sessionClimbPrs += 1;
          const climbWord = locale === 'en' ? 'Climbing' : 'Escalada';
          const triesWord = locale === 'en' ? 'try/tries' : 'intento/s';
          const prText = `${r.displayLabel} (${climbWord})`;
          if (!firstSessionPrLabel) firstSessionPrLabel = prText;
          prsForAnecdotes.push({
            dateIso: w.date_iso,
            text: `${w.date_iso}: ${climbWord} ${r.displayLabel} (${r.attempts} ${triesWord})`,
          });
          if (r.completedAt != null) exactPrMoments.push({ id: `prroute:${r.id}`, at: r.completedAt, label: prText });
        }
        if (r.gradeScore > 0 && r.gradeScore >= bestClimbScore) {
          bestClimbScore = r.gradeScore;
          bestGradeLabel = r.displayLabel;
        }
        if (r.attempts >= 2 && (!nemesisRoute || r.attempts > nemesisRoute.attempts)) {
          nemesisRoute = { label: r.displayLabel, attempts: r.attempts, dateIso: w.date_iso, isCompleted: true };
        }
      } else if (r.attempts >= 2 && (!nemesisProjectRoute || r.attempts > nemesisProjectRoute.attempts)) {
        nemesisProjectRoute = { label: r.displayLabel, attempts: r.attempts, dateIso: w.date_iso, isCompleted: false };
      }
      for (const c of r.colors) {
        const cur = colorStats.get(c) ?? { count: 0, completedCount: 0 };
        cur.count += 1;
        if (r.isCompleted) cur.completedCount += 1;
        colorStats.set(c, cur);
      }
    }

    if (w.duration_minutes > 0 || w.finished_at != null) {
      musicCandidateWorkouts.push({
        id: w.id,
        name: w.name,
        startedAt: w.started_at,
        finishedAt: w.finished_at,
        durationMinutes: w.duration_minutes,
        hasPr: sessionStrengthPrs + sessionClimbPrs > 0,
        prLabel: firstSessionPrLabel ?? w.name,
      });
    }
  }

  const totalWorkouts = strengthSessions + climbingSessions + cardioSessions + otherSessions;

  const boundaryRows = sqlite
    .prepare(
      `SELECT w.id, w.date_iso, w.source, w.exercise_type, w.name,
              EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id) AS has_routes
       FROM fitness_workouts w
       WHERE (w.date_iso >= ? AND w.date_iso < ?)
          OR (w.date_iso > ? AND w.date_iso <= ?)`
    )
    .all(shiftDateIso(yearStart, -6), yearStart, yearEnd, shiftDateIso(yearEnd, 6)) as Array<{
    id: number;
    date_iso: string;
    source: string;
    exercise_type: string | null;
    name: string;
    has_routes: number;
  }>;
  for (const bw of boundaryRows) {
    const bwKind = bw.has_routes > 0 ? 'indoor_climbing' : classifyWorkoutActivity(bw.source, bw.exercise_type, bw.name);
    if (bwKind === 'walking') continue;
    const wkKey = getIsoWeekKey(bw.date_iso);
    weekWorkoutCounts.set(wkKey, (weekWorkoutCounts.get(wkKey) ?? 0) + 1);
  }

  const allYearWeeks: string[] = [];
  const seenYearWeeks = new Set<string>();
  for (let cursorIso = yearStart; cursorIso <= yearEnd; cursorIso = shiftDateIso(cursorIso, 1)) {
    const wkKey = getIsoWeekKey(cursorIso);
    if (!seenYearWeeks.has(wkKey)) {
      seenYearWeeks.add(wkKey);
      allYearWeeks.push(wkKey);
    }
  }

  let bestWeeklyStreak = 0;
  let curStreak = 0;
  let weeksMeetingGoal = 0;
  let firstWeekWithWorkoutIdx = -1;
  allYearWeeks.forEach((wk, idx) => {
    const cnt = weekWorkoutCounts.get(wk) ?? 0;
    if (cnt > 0 && firstWeekWithWorkoutIdx === -1) firstWeekWithWorkoutIdx = idx;
    if (cnt >= weeklyGoal) {
      weeksMeetingGoal += 1;
      curStreak += 1;
      if (curStreak > bestWeeklyStreak) bestWeeklyStreak = curStreak;
    } else {
      curStreak = 0;
    }
  });
  const activeSpanWeeks =
    firstWeekWithWorkoutIdx >= 0 ? Math.max(1, allYearWeeks.length - firstWeekWithWorkoutIdx) : 0;

  const monthlyWorkouts = Array.from({ length: 12 }, (_, idx) => {
    const month = idx + 1;
    return {
      month,
      label: getMonthShortName(month, locale),
      workouts: monthCounts.get(`${year}-${String(month).padStart(2, '0')}`) ?? 0,
    };
  });
  const firstActiveMonth = monthlyWorkouts.find((m) => m.workouts > 0)?.month ?? null;
  const totalHours = round1(totalMinutes / 60);
  const volumeTons = round1(totalVolumeKg / 1000);
  const yearOverYear = computeWrappedYearOverYear(sqlite, { year, totalWorkouts, totalHours, volumeTons, cutoffMmDd });

  let favoriteWeekday: string | null = null;
  let maxWdCount = 0;
  weekdayCounts.forEach((cnt, idx) => {
    if (cnt > maxWdCount) {
      maxWdCount = cnt;
      favoriteWeekday = getWeekdayName(idx, locale);
    }
  });
  const favoriteTimeSlot =
    [...timeSlotCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0]?.[0] ?? null;
  const peakMonthEntry =
    [...monthCounts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0] ?? null;
  const topExerciseEntry =
    [...exerciseAgg.values()].sort(
      (a, b) => b.setsCount - a.setsCount || b.volumeKg - a.volumeKg || a.name.localeCompare(b.name)
    )[0] ?? null;

  const biggestE1RmGain = computeConsolidatedE1RmGain(exerciseTimeline);
  const anatomy = buildAnatomySummary({
    muscleEffectiveSets,
    subgroupEffectiveSets,
    patternEffectiveSets,
    discomfortDaysByZone,
    locale,
  });

  const perceivedDominantEntry =
    perceivedTotal > 0
      ? (Object.entries(perceivedCounts) as Array<[WorkoutPerceivedDifficulty, number]>).sort((a, b) => b[1] - a[1])[0] ?? null
      : null;
  const perceivedDifficulty =
    perceivedTotal > 0
      ? {
          totalLogged: perceivedTotal,
          dominant: perceivedDominantEntry
            ? {
                id: perceivedDominantEntry[0],
                count: perceivedDominantEntry[1],
                pct: Math.round((perceivedDominantEntry[1] / perceivedTotal) * 100),
              }
            : null,
          counts: perceivedCounts,
        }
      : null;

  const verticalMetersEst = completedRoutes * 4;
  const colorBreakdown = CLIMBING_COLOR_IDS.map((colorId) => {
    const st = colorStats.get(colorId);
    return {
      colorId,
      label: getLocalizedClimbingColorLabel(colorId, locale),
      hex: CLIMBING_LEVEL_BY_ID[colorId].hex,
      count: st?.count ?? 0,
      completedCount: st?.completedCount ?? 0,
    };
  }).filter((c) => c.count > 0);

  const { healthLogsForAnalytics, health, checkinDays, habitsAndBody } =
    aggregateAnnualHealthAndHabits(sqlite, {
      yearStart,
      yearEnd,
      timeZone,
      healthModuleEnabled,
      activeDaySet,
      hydratedWorkoutsForAnalytics,
      checkins,
      tagLabels,
      locale,
    });

  const peakMonthNum = peakMonthEntry ? Number(peakMonthEntry[0].slice(5, 7)) : null;
  const anecdotes = buildAnnualAnecdotes({
    year,
    isPreview,
    timeZone,
    nowUnixSec,
    locale,
    monthlyWorkouts,
    firstActiveMonth,
    peakMonthNum,
    longestSessionRow,
    shortestSessionRow,
    prsForAnecdotes,
    exerciseAgg,
    rankedMuscles: anatomy.rankedMuscles,
    discomfortDaysByZone,
    healthLogsForAnalytics,
    bestRecoveryNight: health.bestRecoveryNight,
    rawWorkoutNotes,
    checkins,
  });

  const topRoutineEntry = [...routineCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;
  const topEquipEntry = [...equipmentCounts.entries()].sort((a, b) => b[1] - a[1])[0] ?? null;

  return {
    totalWorkouts,
    strengthSessions,
    climbingSessions,
    cardioSessions,
    otherSessions,
    h1Workouts,
    h2Workouts,
    activeDays: activeDaySet.size,
    totalMinutes,
    totalHours,
    strengthMinutes,
    climbingMinutes,
    cardioMinutes,
    timeEquivalenceLabel: formatTimeEquivalence(totalMinutes, locale),
    weeksMeetingGoal,
    activeSpanWeeks,
    bestWeeklyStreak,
    firstActiveMonth,
    favoriteWeekday,
    favoriteTimeSlot,
    peakMonth: peakMonthEntry
      ? { month: peakMonthNum!, monthLabel: formatMonthLabel(peakMonthEntry[0], locale), workouts: peakMonthEntry[1] }
      : null,
    monthlyWorkouts,
    yearOverYear,
    topRoutine: topRoutineEntry ? { name: topRoutineEntry[0], count: topRoutineEntry[1] } : null,
    walkingSessions,
    walkingKm: round1(walkingDistanceM / 1000),
    perceivedDifficulty,
    totalVolumeKg,
    volumeTons,
    equivalenceLabel: formatTonnageEquivalence(volumeTons, locale),
    totalSets,
    totalStrengthPrs,
    uniqueExercisesCount: exerciseAgg.size,
    topExercise: topExerciseEntry
      ? { name: topExerciseEntry.name, setsCount: topExerciseEntry.setsCount, volumeKg: Math.round(topExerciseEntry.volumeKg) }
      : null,
    biggestE1RmGain,
    avgRir: avgOf(rirVals),
    failureOrDropSets,
    preWorkoutSessions,
    preWorkoutPct: totalWorkouts > 0 ? Math.round((preWorkoutSessions / totalWorkouts) * 100) : null,
    favoriteEquipment: topEquipEntry
      ? { id: topEquipEntry[0], label: getEquipmentLabel(topEquipEntry[0], locale), setsCount: topEquipEntry[1] }
      : null,
    avgWorkoutHrBpm: workoutHrVals.length > 0 ? Math.round(workoutHrVals.reduce((a, b) => a + b, 0) / workoutHrVals.length) : null,
    totalWorkoutCaloriesKcal: Math.round(totalWorkoutCaloriesKcal),
    totalEffectiveMuscleSets: anatomy.totalEffectiveMuscleSets,
    sessionsWithSets,
    topGroups: anatomy.topGroups,
    movementPatterns: anatomy.movementPatterns,
    neglectedGroup: anatomy.neglectedGroup,
    topSubgroups: anatomy.topSubgroups,
    neglectedEssentialSubgroup: anatomy.neglectedEssentialSubgroup,
    cardioWorkouts,
    totalRoutes,
    completedRoutes,
    sendRatePct: totalRoutes > 0 ? Math.round((completedRoutes / totalRoutes) * 100) : null,
    flashCount,
    flashRatePct: completedRoutes > 0 ? Math.round((flashCount / completedRoutes) * 100) : null,
    totalAttempts,
    climbPrCount,
    bestGradeLabel,
    verticalMetersEst,
    verticalEquivalence: formatVerticalEquivalence(verticalMetersEst, locale),
    colorBreakdown,
    nemesisRoute: nemesisRoute ?? nemesisProjectRoute,
    healthLogsForAnalytics,
    health,
    checkinDays,
    habitsAndBody,
    tagLabels,
    musicCandidateWorkouts,
    exactPrMoments,
    anecdotes,
  };
}
