import {
  AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR,
  BEDTIME_SENSITIVE_TAG_SLUGS,
} from '../../../../shared/checkins.js';
import type {
  DailyDiscomfortMap,
  DailyMusicFeatures,
  MuscleGroup,
  WorkoutActivityKind,
} from '../../../../shared/types.js';
import type { DailyCheckinRow } from '../../checkins.js';
import { classifyWorkoutActivity } from '../../fitness.js';
import { getHourInTz, shiftDateIso } from '../../../utils/time.js';
import {
  clamp,
  computeBedtimeMinutesShifted,
  computeCircularMeanMinutes,
  computeReadinessFromScores,
  computeRobustZScore,
  daysBetweenInclusive,
  mean,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from '../health-features.js';

export type { DailyCheckinRow };

export interface DayFeatureVector {
  dateIso: string;
  steps: number | null;
  activeMinutes: number | null;
  activeCaloriesKcal: number | null;
  sleepMinutes: number | null;
  sleepDeepMinutes: number | null;
  sleepDeepPct: number | null;
  sleepDebt7dMinutes: number | null;
  bedtimeShifted: number | null;
  restingHrBpm: number | null;
  hrvMs: number | null;
  readinessScore?: number | null;
  acwr: number | null;
  trainingAcwr?: number | null;
  trainingLoad: number | null;
  effectiveSets: number;
  climbingMinutes: number;
  hasLoadWorkout: boolean;
  hasPreWorkout: boolean;
  hasAfternoonPreWorkout: boolean;
  workoutAvgRir: number | null;
  workoutPrCount: number;
  workoutStartHour: number | null;
  hasClimbing: boolean;
  hasPullWorkout: boolean;
  weightedMuscleSets: Partial<Record<MuscleGroup, number>>;
  cardiacEfficiency: number | null;
  intraSetRepDropPct: number | null;
  intraSetRirDrop: number | null;
  hasCheckin: boolean;
  perceivedEnergy: number | null;
  perceivedStress: number | null;
  tags: string[];
  tagSet: Set<string>;
  discomforts: DailyDiscomfortMap;
  maxDiscomfortSeverity: number | null;
  activeDiscomfortCount: number;
  preSleepListeningMin?: number | null;
  preSleepHasMusic?: boolean;
  preSleepMusicBpm?: number | null;
  preSleepMusicEnergy?: number | null;
  preSleepMusicArousal?: number | null;
  preSleepMusicLufs?: number | null;
  preSleepCalmShare?: number | null;
  preSleepSilenceBeforeMin?: number | null;
  workoutMusicBpm?: number | null;
  workoutMusicEnergy?: number | null;
  workoutMusicCoverage?: number | null;
}

function accumulateWeightedMuscleSets(
  sets: WorkoutSetRow[],
  target: Partial<Record<MuscleGroup, number>>
): void {
  for (const s of sets) {
    target[s.muscleGroup] = round1((target[s.muscleGroup] ?? 0) + 1);
    for (const sec of s.secondaryMuscles ?? []) {
      if (sec !== s.muscleGroup) {
        target[sec] = round1((target[sec] ?? 0) + 0.5);
      }
    }
  }
}

function pickWorkingWeightPair(sets: WorkoutSetRow[]): [WorkoutSetRow, WorkoutSetRow] | null {
  if (sets.length < 2) return null;
  const first = sets[0]!;
  const last = sets[sets.length - 1]!;
  const within5Pct = (a: number, b: number) =>
    a === 0 && b === 0 ? true : a > 0 && Math.abs(b - a) / a <= 0.05;
  if (within5Pct(first.weightKg, last.weightKg)) {
    return [first, last];
  }
  const maxWeight = Math.max(...sets.map((s) => s.weightKg));
  if (maxWeight <= 0) return null;
  const topBracket = sets.filter((s) => Math.abs(s.weightKg - maxWeight) / maxWeight <= 0.05);
  if (topBracket.length < 2) return null;
  return [topBracket[0]!, topBracket[topBracket.length - 1]!];
}

export function computeIntraSetFatigue(effSets: WorkoutSetRow[]): {
  repDropPct: number | null;
  rirDrop: number | null;
} {
  const byExercise = new Map<string, WorkoutSetRow[]>();
  for (const s of effSets) {
    if (s.setType === 'dropset') continue;
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const arr = byExercise.get(key);
    if (arr) arr.push(s);
    else byExercise.set(key, [s]);
  }

  const repDrops: number[] = [];
  const rirDrops: number[] = [];

  for (const rawSets of byExercise.values()) {
    if (rawSets.length < 2) continue;
    const sets = [...rawSets].sort((a, b) => (a.setNumber ?? 0) - (b.setNumber ?? 0));
    const repPair = pickWorkingWeightPair(sets);
    if (repPair && repPair[0].reps > 0) {
      repDrops.push(((repPair[0].reps - repPair[1].reps) / repPair[0].reps) * 100);
    }

    const rirSets = sets.filter((s) => s.rir != null && Number.isFinite(s.rir));
    const rirPair = pickWorkingWeightPair(rirSets);
    if (rirPair) {
      rirDrops.push(rirPair[0].rir! - rirPair[1].rir!);
    }
  }

  return {
    repDropPct: repDrops.length > 0 ? round1(mean(repDrops)!) : null,
    rirDrop: rirDrops.length > 0 ? round2(mean(rirDrops)!) : null,
  };
}

function hasWorkoutActivity(w: WorkoutLogRow, effectiveSetsCount?: number): boolean {
  const effCount =
    effectiveSetsCount ?? w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup').length;
  return effCount > 0 || (w.climbingRoutes?.length ?? 0) > 0 || w.durationMinutes > 0;
}

export function hasAfternoonPreWorkoutForDay(params: {
  checkin?: DailyCheckinRow | null;
  workouts: readonly WorkoutLogRow[];
  timeZone?: string;
}): boolean {
  const { checkin, workouts, timeZone } = params;
  const legacyHasPreWorkout = workouts.some((w) => w.preWorkout);
  const hasPreWorkout = checkin ? checkin.tags.includes('pre_workout') : legacyHasPreWorkout;
  if (!hasPreWorkout) return false;

  const hasLegacyAfternoon = workouts.some(
    (w) =>
      w.preWorkout && getHourInTz(w.startedAt, timeZone) >= AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR
  );
  if (!checkin) return hasLegacyAfternoon;
  if (hasLegacyAfternoon) return true;

  return workouts.some((w) => {
    const kind =
      w.activityKind ??
      classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    if (kind === 'walking') return false;
    return (
      hasWorkoutActivity(w) &&
      getHourInTz(w.startedAt, timeZone) >= AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR
    );
  });
}

export interface WorkoutLoadInput {
  durationMinutes: number;
  sets: ReadonlyArray<{
    isCompleted: boolean;
    setType: string;
    rir?: number | null;
    muscleGroup?: string | null;
  }>;
  climbingRoutes?: ReadonlyArray<{ gradeScore: number; isCompleted: boolean; attempts: number }>;
  avgHrBpm?: number | null;
  activeZoneMinutes?: number | null;
  hrZoneMinutes?: {
    light?: number;
    moderate?: number;
    vigorous?: number;
    peak?: number;
  } | null;
}

const COMPOUND_LARGE_MUSCLES = new Set(['quads', 'hamstrings', 'glutes', 'back', 'chest']);
const ISOLATION_MUSCLES = new Set(['biceps', 'triceps', 'forearms', 'calves', 'core']);

export function computeWorkoutLoadScore(
  w: WorkoutLoadInput,
  activityKind: WorkoutActivityKind
): number {
  const completed = w.sets.filter((s) => s.isCompleted);
  const effectiveSets = completed.filter((s) => s.setType !== 'warmup');
  const effectiveCount = effectiveSets.length;
  if (activityKind === 'walking') {
    return 0;
  }
  if (activityKind === 'indoor_climbing') {
    const routes = w.climbingRoutes ?? [];
    if (routes.length > 0) {
      const routePoints = routes.reduce((acc, r) => {
        const diffFactor = Math.max(0.6, r.gradeScore / 45);
        const completionBonus = r.isCompleted ? 1 : 0.45;
        const effortMult = 1 + Math.min(3, Math.max(0, r.attempts - 1)) * 0.15;
        return acc + 2.5 * diffFactor * completionBonus * effortMult;
      }, 0);
      return round1(Math.max(12, w.durationMinutes * 0.45 + routePoints));
    }
    if (effectiveCount === 0 && w.durationMinutes <= 0) {
      return 0;
    }
    return round1(Math.max(10, w.durationMinutes * 0.65 + effectiveCount * 2));
  }
  if (activityKind === 'strength') {
    if (effectiveCount > 0) {
      // No infla la carga de fuerza por descansar más minutos: pondera por grupo muscular
      // (cuando se informa) y proximidad al fallo (RIR).
      const load = effectiveSets.reduce((acc, s) => {
        let base = 6.2;
        if (s.muscleGroup) {
          if (COMPOUND_LARGE_MUSCLES.has(s.muscleGroup)) base = 6.6;
          else if (s.muscleGroup === 'shoulders') base = 6.0;
          else if (ISOLATION_MUSCLES.has(s.muscleGroup)) base = 4.8;
        }
        const effectiveRir =
          s.setType === 'failure'
            ? 0
            : typeof s.rir === 'number' && Number.isFinite(s.rir)
              ? s.rir
              : null;
        const rirWeight =
          effectiveRir !== null
            ? base + (2 - Math.min(4, Math.max(0, effectiveRir))) * 0.4
            : base;
        return acc + rirWeight;
      }, 0);
      return round1(load);
    }
    return round1(w.durationMinutes * 0.55);
  }
  const hz = w.hrZoneMinutes;
  const light = Math.max(0, hz?.light ?? 0);
  const moderate = Math.max(0, hz?.moderate ?? 0);
  const vigorous = Math.max(0, hz?.vigorous ?? 0);
  const peak = Math.max(0, hz?.peak ?? 0);
  const sumZones = light + moderate + vigorous + peak;
  if (sumZones > 0) {
    return round1(
      light * 0.55 +
        moderate * 0.95 +
        vigorous * 1.35 +
        peak * 1.75 +
        Math.max(0, w.durationMinutes - sumZones) * 0.75
    );
  }
  if (w.activeZoneMinutes != null && w.activeZoneMinutes > 0) {
    return round1(
      w.activeZoneMinutes * 1.15 + Math.max(0, w.durationMinutes - w.activeZoneMinutes) * 0.55
    );
  }
  if (w.avgHrBpm != null && w.avgHrBpm > 90) {
    const mult = clamp(0.65 + ((w.avgHrBpm - 110) / 55) * 0.75, 0.6, 1.55);
    return round1(w.durationMinutes * mult);
  }
  return round1(w.durationMinutes * 0.9 + effectiveCount * 2);
}

export interface TrainingAcwrEntry {
  dateIso: string;
  loadScore: number;
}

export interface TrainingAcwrResult {
  acute7dLoad: number | null;
  chronic28dWeeklyLoad: number | null;
  ratio: number | null;
}

export function computeTrainingAcwr(params: {
  entries: TrainingAcwrEntry[];
  endDateIso: string;
  earliestLoadDateIso?: string | null;
}): TrainingAcwrResult {
  const { entries, endDateIso, earliestLoadDateIso } = params;
  const load7Start = shiftDateIso(endDateIso, -6);
  const load28Start = shiftDateIso(endDateIso, -27);

  const in28d = entries.filter(
    (e) => e.loadScore > 0 && e.dateIso >= load28Start && e.dateIso <= endDateIso
  );
  if (in28d.length < 2) {
    return { acute7dLoad: null, chronic28dWeeklyLoad: null, ratio: null };
  }

  const hasChronicBase = in28d.some((e) => e.dateIso < load7Start);
  if (!hasChronicBase) {
    return { acute7dLoad: null, chronic28dWeeklyLoad: null, ratio: null };
  }

  let earliestIn28d = in28d[0]!.dateIso;
  for (const e of in28d) {
    if (e.dateIso < earliestIn28d) earliestIn28d = e.dateIso;
  }
  const earliestKnown =
    earliestLoadDateIso && earliestLoadDateIso < earliestIn28d
      ? earliestLoadDateIso
      : earliestIn28d;

  const chronicWeeks =
    earliestKnown <= load28Start
      ? 4
      : clamp(daysBetweenInclusive(earliestKnown, endDateIso) / 7, 2, 4);

  // ACWR desacoplado: 7d agudo frente a las 3 semanas crónicas previas (excluyendo la semana aguda).
  // Con < 3 sesiones previas en el periodo crónico el ratio es inestable y se suprime (null).
  const acute7 = in28d
    .filter((e) => e.dateIso >= load7Start)
    .reduce((acc, e) => acc + e.loadScore, 0);
  const priorChronicEntries = in28d.filter((e) => e.dateIso < load7Start);
  const priorChronicSpanDays = daysBetweenInclusive(earliestKnown, shiftDateIso(load7Start, -1));
  const priorChronicWeeks = Math.max(1, Math.min(3, chronicWeeks - 1));
  const priorChronicTotal = priorChronicEntries.reduce((acc, e) => acc + e.loadScore, 0);
  const acute7dLoad = round1(acute7);
  if (priorChronicSpanDays < 10 || priorChronicEntries.length < 3 || priorChronicTotal <= 0) {
    return {
      acute7dLoad,
      chronic28dWeeklyLoad:
        priorChronicTotal > 0 ? round1(priorChronicTotal / priorChronicWeeks) : null,
      ratio: null,
    };
  }
  const chronic28dWeeklyLoad = round1(priorChronicTotal / priorChronicWeeks);
  const ratio =
    chronic28dWeeklyLoad > 0 ? round2(acute7dLoad / chronic28dWeeklyLoad) : null;

  return { acute7dLoad, chronic28dWeeklyLoad, ratio };
}

export function buildDayFeatureMap(params: {
  dailyLogs: HealthDailyRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  startIso: string;
  endIso: string;
  timeZone?: string;
  sleepGoalMinutes?: number;
}): Map<string, DayFeatureVector> {
  const { dailyLogs, workouts, startIso, endIso, timeZone } = params;
  const sleepGoalMinutes = params.sleepGoalMinutes ?? 450;
  const allDailyByDate = new Map<string, HealthDailyRow>();
  const dailyByDate = new Map<string, HealthDailyRow>();
  for (const r of dailyLogs) {
    allDailyByDate.set(r.dateIso, r);
    if (r.dateIso >= startIso && r.dateIso <= endIso) {
      dailyByDate.set(r.dateIso, r);
    }
  }

  const checkinByDate = new Map<string, DailyCheckinRow>();
  for (const c of params.dailyCheckins ?? []) {
    if (c.dateIso >= startIso && c.dateIso <= endIso) {
      checkinByDate.set(c.dateIso, c);
    }
  }

  const bedtimeCenterMod = computeCircularMeanMinutes(
    [...dailyByDate.values()]
      .filter((d) => d.sleepMinutes == null || d.sleepMinutes >= 180)
      .map((d) => d.sleepStartAt)
  );

  const workoutsInWindow = workouts.filter((w) => w.dateIso >= startIso && w.dateIso <= endIso);
  const anyLoadWorkouts = workoutsInWindow.some((w) => {
    const kind = w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    return (kind === 'strength' || kind === 'indoor_climbing') && hasWorkoutActivity(w);
  });

  const workoutsByDate = new Map<string, WorkoutLogRow[]>();
  for (const w of workoutsInWindow) {
    const arr = workoutsByDate.get(w.dateIso);
    if (arr) arr.push(w);
    else workoutsByDate.set(w.dateIso, [w]);
  }

  const trainingAcwrEntries: TrainingAcwrEntry[] = [];
  for (const w of workouts) {
    if (w.dateIso > endIso) continue;
    const kind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    const loadScore = computeWorkoutLoadScore(w, kind);
    if (loadScore > 0) {
      trainingAcwrEntries.push({ dateIso: w.dateIso, loadScore });
    }
  }
  const earliestLoadDateIso =
    trainingAcwrEntries.length > 0
      ? trainingAcwrEntries.reduce(
          (min, e) => (e.dateIso < min ? e.dateIso : min),
          trainingAcwrEntries[0]!.dateIso
        )
      : null;

  const allDates = new Set<string>([
    ...dailyByDate.keys(),
    ...workoutsByDate.keys(),
    ...checkinByDate.keys(),
  ]);
  const out = new Map<string, DayFeatureVector>();

  for (const dateIso of allDates) {
    const d = dailyByDate.get(dateIso);
    const c = checkinByDate.get(dateIso);
    const dayWorkouts = workoutsByDate.get(dateIso) ?? [];

    let loadSum = 0;
    let effectiveSetsSum = 0;
    let climbingMinutesSum = 0;
    let hasLoadWorkout = false;
    let hasClimbing = false;
    let hasPullWorkout = false;
    let legacyHasPreWorkout = false;
    let legacyHasAfternoonPreWorkout = false;
    const rirs: number[] = [];
    const loadHours: number[] = [];
    const activeWorkoutHours: number[] = [];
    const sessionRepDrops: number[] = [];
    const sessionRirDrops: number[] = [];
    const cardiacEffs: number[] = [];
    const weightedMuscleSets: Partial<Record<MuscleGroup, number>> = {};
    let prSum = 0;

    for (const w of dayWorkouts) {
      const kind =
        w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
      const load = computeWorkoutLoadScore(w, kind);
      loadSum += load;
      const completed = w.sets.filter((s) => s.isCompleted);
      const eff = completed.filter((s) => s.setType !== 'warmup');
      const isActiveWorkout = hasWorkoutActivity(w, eff.length);
      effectiveSetsSum += eff.length;
      prSum += completed.filter((s) => s.isPr).length;
      if (eff.length > 0) {
        const sessionFatigue = computeIntraSetFatigue(eff);
        if (sessionFatigue.repDropPct !== null) sessionRepDrops.push(sessionFatigue.repDropPct);
        if (sessionFatigue.rirDrop !== null) sessionRirDrops.push(sessionFatigue.rirDrop);
      }
      accumulateWeightedMuscleSets(eff, weightedMuscleSets);
      for (const s of eff) {
        if (s.rir != null && Number.isFinite(s.rir)) rirs.push(s.rir);
        if (s.muscleGroup === 'back' || s.muscleGroup === 'biceps') {
          hasPullWorkout = true;
        }
      }
      if (kind === 'indoor_climbing' && isActiveWorkout) {
        climbingMinutesSum += w.durationMinutes;
        hasClimbing = true;
      }
      if ((kind === 'strength' || kind === 'indoor_climbing') && isActiveWorkout) {
        hasLoadWorkout = true;
        loadHours.push(getHourInTz(w.startedAt, timeZone));
      }
      if (kind !== 'walking' && isActiveWorkout) {
        activeWorkoutHours.push(getHourInTz(w.startedAt, timeZone));
      }
      if (load > 0 && w.avgHrBpm != null && w.avgHrBpm > 0) {
        cardiacEffs.push(load / w.avgHrBpm);
      }
      if (w.preWorkout) {
        legacyHasPreWorkout = true;
        const startHour = getHourInTz(w.startedAt, timeZone);
        if (startHour >= AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR) {
          legacyHasAfternoonPreWorkout = true;
        }
      }
    }

    // Regla autoritativa: si existe check-in para dateIso, manda la tag `pre_workout`
    const hasPreWorkout = c ? c.tags.includes('pre_workout') : legacyHasPreWorkout;
    const hasAfternoonPreWorkout = hasPreWorkout
      ? c
        ? activeWorkoutHours.some((h) => h >= AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR) ||
          legacyHasAfternoonPreWorkout
        : legacyHasAfternoonPreWorkout
      : false;

    const tags = c?.tags ?? [];
    const tagSet = new Set(tags);
    const discomforts = c?.discomforts ?? {};
    const discomfortVals = Object.values(discomforts).filter(
      (v): v is 1 | 2 | 3 => v === 1 || v === 2 || v === 3
    );
    const maxDiscomfortSeverity =
      discomfortVals.length > 0 ? Math.max(...discomfortVals) : null;
    const activeDiscomfortCount = discomfortVals.length;
    const hasCheckin = Boolean(
      c &&
        (c.energyScore != null ||
          c.stressScore != null ||
          tags.length > 0 ||
          activeDiscomfortCount > 0 ||
          c.notes != null)
    );

    const fatigue = {
      repDropPct: sessionRepDrops.length > 0 ? round1(mean(sessionRepDrops)!) : null,
      rirDrop: sessionRirDrops.length > 0 ? round2(mean(sessionRirDrops)!) : null,
    };
    const sleepDeepPct =
      d?.sleepMinutes != null && d.sleepMinutes > 0 && d.sleepDeepMinutes != null
        ? round1((d.sleepDeepMinutes / d.sleepMinutes) * 100)
        : null;

    // Rolling 7d/28d ACWR and 7d sleep debt anchored on dateIso
    const acute7Active: number[] = [];
    const sleep7Vals: number[] = [];
    for (let offset = -6; offset <= 0; offset += 1) {
      const row = allDailyByDate.get(shiftDateIso(dateIso, offset));
      if (!row) continue;
      if (row.activeMinutes != null && Number.isFinite(row.activeMinutes)) {
        acute7Active.push(row.activeMinutes);
      }
      if (row.sleepMinutes != null && Number.isFinite(row.sleepMinutes) && row.sleepMinutes > 0) {
        sleep7Vals.push(row.sleepMinutes);
      }
    }
    const chronic21Active: number[] = [];
    for (let offset = -27; offset <= -7; offset += 1) {
      const row = allDailyByDate.get(shiftDateIso(dateIso, offset));
      if (row?.activeMinutes != null && Number.isFinite(row.activeMinutes)) {
        chronic21Active.push(row.activeMinutes);
      }
    }
    const acute7Avg = acute7Active.length >= 3 ? round1(mean(acute7Active)!) : null;
    const chronic21Avg = chronic21Active.length >= 7 ? round1(mean(chronic21Active)!) : null;
    const acwr =
      acute7Avg !== null && chronic21Avg !== null && chronic21Avg > 0
        ? round2(acute7Avg / chronic21Avg)
        : null;
    const trainingAcwr = computeTrainingAcwr({
      entries: trainingAcwrEntries,
      endDateIso: dateIso,
      earliestLoadDateIso,
    }).ratio;
    const sleepDebt7dSum =
      sleep7Vals.length >= 3
        ? sleep7Vals.reduce((acc, mins) => acc + (sleepGoalMinutes - mins), 0)
        : null;
    const sleepDebt7dMinutes =
      sleepDebt7dSum !== null
        ? Math.round(
            Math.max(
              0,
              sleep7Vals.length < 7 ? (sleepDebt7dSum * 7) / sleep7Vals.length : sleepDebt7dSum
            )
          )
        : null;

    // Baseline estrictamente previa [dateIso - 30d .. dateIso - 1d] para Readiness sin sesgo
    const prior30Hrv: number[] = [];
    const prior30Rhr: number[] = [];
    const prior30Resp: number[] = [];
    for (let offset = -30; offset <= -1; offset += 1) {
      const row = allDailyByDate.get(shiftDateIso(dateIso, offset));
      if (!row) continue;
      if (row.hrvMs != null && Number.isFinite(row.hrvMs)) prior30Hrv.push(row.hrvMs);
      if (row.restingHrBpm != null && Number.isFinite(row.restingHrBpm)) {
        prior30Rhr.push(row.restingHrBpm);
      }
      if (row.respiratoryRateBrpm != null && Number.isFinite(row.respiratoryRateBrpm)) {
        prior30Resp.push(row.respiratoryRateBrpm);
      }
    }
    const hasDayBiometrics =
      d != null &&
      (d.hrvMs != null ||
        d.restingHrBpm != null ||
        (d.sleepMinutes != null && d.sleepMinutes > 0));
    const hrvZDay =
      d?.hrvMs != null
        ? computeRobustZScore(round1(d.hrvMs), prior30Hrv, ROBUST_Z_MIN_SCALE.hrvMs)
        : null;
    const rhrZDay =
      d?.restingHrBpm != null
        ? computeRobustZScore(Math.round(d.restingHrBpm), prior30Rhr, ROBUST_Z_MIN_SCALE.rhrBpm)
        : null;
    const respZDay =
      d?.respiratoryRateBrpm != null
        ? computeRobustZScore(
            round1(d.respiratoryRateBrpm),
            prior30Resp,
            ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
          )
        : null;
    const skinTempDeltaC =
      d?.skinTempDeviationC != null ? round2(d.skinTempDeviationC) : null;
    const readinessScore = hasDayBiometrics
      ? computeReadinessFromScores({
          hrvZ: hrvZDay,
          rhrZ: rhrZDay,
          sleepDebt7dMin: sleepDebt7dMinutes,
          respiratoryZ: respZDay,
          skinTempDeltaC,
          spo2AvgPct: d?.spo2AvgPct ?? null,
        }).score
      : null;

    const m = params.musicByDate?.get(dateIso);
    out.set(dateIso, {
      dateIso,
      steps: d?.steps ?? null,
      activeMinutes: d?.activeMinutes ?? null,
      activeCaloriesKcal: d?.activeCaloriesKcal ?? null,
      sleepMinutes: d?.sleepMinutes ?? null,
      sleepDeepMinutes: d?.sleepDeepMinutes ?? null,
      sleepDeepPct,
      sleepDebt7dMinutes,
      bedtimeShifted:
        d && (d.sleepMinutes == null || d.sleepMinutes >= 180)
          ? computeBedtimeMinutesShifted(d.sleepStartAt, bedtimeCenterMod)
          : null,
      restingHrBpm: d?.restingHrBpm ?? null,
      hrvMs: d?.hrvMs ?? null,
      readinessScore,
      acwr,
      trainingAcwr,
      trainingLoad: anyLoadWorkouts ? round1(loadSum) : null,
      effectiveSets: effectiveSetsSum,
      climbingMinutes: climbingMinutesSum,
      hasLoadWorkout,
      hasPreWorkout,
      hasAfternoonPreWorkout,
      workoutAvgRir: rirs.length > 0 ? round2(mean(rirs)!) : null,
      workoutPrCount: prSum,
      workoutStartHour: loadHours.length > 0 ? round1(mean(loadHours)!) : null,
      hasClimbing,
      hasPullWorkout,
      weightedMuscleSets,
      cardiacEfficiency: cardiacEffs.length > 0 ? round2(mean(cardiacEffs)!) : null,
      intraSetRepDropPct: fatigue.repDropPct,
      intraSetRirDrop: fatigue.rirDrop,
      hasCheckin,
      perceivedEnergy: c?.energyScore ?? null,
      perceivedStress: c?.stressScore ?? null,
      tags,
      tagSet,
      discomforts,
      maxDiscomfortSeverity,
      activeDiscomfortCount,
      preSleepListeningMin: m?.preSleepListeningMin ?? null,
      preSleepHasMusic: m?.preSleepHasMusic ?? false,
      preSleepMusicBpm: m?.preSleepMusicBpm ?? null,
      preSleepMusicEnergy: m?.preSleepMusicEnergy ?? null,
      preSleepMusicArousal: m?.preSleepMusicArousal ?? null,
      preSleepMusicLufs: m?.preSleepMusicLufs ?? null,
      preSleepCalmShare: m?.preSleepCalmShare ?? null,
      preSleepSilenceBeforeMin: m?.preSleepSilenceBeforeMin ?? null,
      workoutMusicBpm: m?.workoutMusicBpm ?? null,
      workoutMusicEnergy: m?.workoutMusicEnergy ?? null,
      workoutMusicCoverage: m?.workoutMusicCoverage ?? null,
    });
  }

  return out;
}

