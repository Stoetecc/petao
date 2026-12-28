import {
  AFTERNOON_PRE_WORKOUT_CUTOFF_HOUR,
  BEDTIME_SENSITIVE_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
} from '../../../shared/checkins.js';
import type {
  CoachConditionedComparisonDTO,
  CoachCorrelationDTO,
  CoachCorrelationPointDTO,
  DailyDiscomfortMap,
  DailyMusicFeatures,
  MuscleGroup,
  WorkoutActivityKind,
} from '../../../shared/types.js';
import type { DailyCheckinRow } from '../checkins.js';
import { classifyWorkoutActivity } from '../fitness.js';
import { getHourInTz, shiftDateIso } from '../../utils/time.js';
import {
  benjaminiHochberg,
  circularBlockPermutationTest,
  effectiveSampleSize,
  mannWhitneyUTest,
} from './stats-rigor.js';
import {
  clamp,
  computeBedtimeMinutesShifted,
  computeCircularMeanMinutes,
  computeReadinessFromScores,
  computeRobustZScore,
  daysBetweenInclusive,
  mean,
  median,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
  spearmanRho,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
  type WorkoutSetRow,
} from './health-features.js';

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

export function computeIntraSetFatigue(effSets: WorkoutSetRow[]): {
  repDropPct: number | null;
  rirDrop: number | null;
} {
  const byExercise = new Map<string, WorkoutSetRow[]>();
  for (const s of effSets) {
    const key = `${s.exerciseId}::${s.equipment ?? ''}`;
    const arr = byExercise.get(key);
    if (arr) arr.push(s);
    else byExercise.set(key, [s]);
  }

  const repDrops: number[] = [];
  const rirDrops: number[] = [];

  for (const sets of byExercise.values()) {
    if (sets.length < 2) continue;
    const first = sets[0]!;
    const last = sets[sets.length - 1]!;
    const similarWeight =
      first.weightKg === 0 && last.weightKg === 0
        ? true
        : first.weightKg > 0 && Math.abs(last.weightKg - first.weightKg) / first.weightKg <= 0.05;
    if (similarWeight && first.reps > 0) {
      repDrops.push(((first.reps - last.reps) / first.reps) * 100);
    }

    const rirSets = sets.filter((s) => s.rir != null && Number.isFinite(s.rir));
    if (rirSets.length >= 2) {
      rirDrops.push(rirSets[0]!.rir! - rirSets[rirSets.length - 1]!.rir!);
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
  sets: ReadonlyArray<{ isCompleted: boolean; setType: string; rir?: number | null }>;
  climbingRoutes?: ReadonlyArray<{ gradeScore: number; isCompleted: boolean; attempts: number }>;
}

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
      // No infla la carga de fuerza por descansar más minutos: pondera por proximidad al fallo (RIR)
      // en la misma escala fisiológica que escalada/cardio (~6.2 pts/serie efectiva en RIR 2).
      const load = effectiveSets.reduce((acc, s) => {
        const rirWeight =
          typeof s.rir === 'number' && Number.isFinite(s.rir)
            ? 6.2 + (2 - Math.min(4, Math.max(0, s.rir))) * 0.4
            : 6.2;
        return acc + rirWeight;
      }, 0);
      return round1(load);
    }
    return round1(w.durationMinutes * 0.55);
  }
  return round1(w.durationMinutes * 0.35 + effectiveCount * 2);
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
  const priorChronicWeeks = Math.max(1, Math.min(3, chronicWeeks - 1));
  const priorChronicTotal = priorChronicEntries.reduce((acc, e) => acc + e.loadScore, 0);
  const acute7dLoad = round1(acute7);
  if (priorChronicEntries.length < 3 || priorChronicTotal <= 0) {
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
    const sleepDebt7dMinutes =
      sleep7Vals.length >= 3
        ? Math.round(Math.max(0, sleep7Vals.reduce((acc, mins) => acc + (sleepGoalMinutes - mins), 0)))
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
      d?.hrvMs != null ? computeRobustZScore(round1(d.hrvMs), prior30Hrv) : null;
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

interface CorrelationPairSpec {
  id: string;
  labelBase: string;
  metricA: string;
  metricB: string;
  domainA: string;
  domainB: string;
  lags: number[];
  workoutDaysOnly?: boolean;
  checkinDaysOnly?: boolean;
  musicPreSleepDaysOnly?: boolean;
  musicWorkoutDaysOnly?: boolean;
  getA: (d: DayFeatureVector) => number | null;
  getB: (d: DayFeatureVector) => number | null;
}

const CORRELATION_SPECS: CorrelationPairSpec[] = [
  {
    id: 'active_to_hrv',
    labelBase: 'Minutos activos vs HRV',
    metricA: 'activeMinutes',
    metricB: 'hrvMs',
    domainA: 'Actividad',
    domainB: 'Recuperación',
    lags: [1, 2, 3],
    getA: (d) => d.activeMinutes,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'active_to_rhr',
    labelBase: 'Minutos activos vs FC reposo',
    metricA: 'activeMinutes',
    metricB: 'restingHrBpm',
    domainA: 'Actividad',
    domainB: 'Recuperación',
    lags: [1, 2, 3],
    getA: (d) => d.activeMinutes,
    getB: (d) => d.restingHrBpm,
  },
  {
    id: 'training_load_to_hrv',
    labelBase: 'Carga de entreno vs HRV',
    metricA: 'trainingLoad',
    metricB: 'hrvMs',
    domainA: 'Entrenamiento',
    domainB: 'Recuperación',
    lags: [1, 2, 3],
    getA: (d) => d.trainingLoad,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'training_load_to_rhr',
    labelBase: 'Carga de entreno vs FC reposo',
    metricA: 'trainingLoad',
    metricB: 'restingHrBpm',
    domainA: 'Entrenamiento',
    domainB: 'Recuperación',
    lags: [1, 2, 3],
    getA: (d) => d.trainingLoad,
    getB: (d) => d.restingHrBpm,
  },
  {
    id: 'sleep_to_hrv',
    labelBase: 'Duración de sueño vs HRV',
    metricA: 'sleepMinutes',
    metricB: 'hrvMs',
    domainA: 'Sueño',
    domainB: 'Recuperación',
    lags: [0, 1],
    getA: (d) => d.sleepMinutes,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'deep_sleep_to_rhr',
    labelBase: 'Sueño profundo vs FC reposo',
    metricA: 'sleepDeepMinutes',
    metricB: 'restingHrBpm',
    domainA: 'Sueño',
    domainB: 'Recuperación',
    lags: [0, 1],
    getA: (d) => d.sleepDeepMinutes,
    getB: (d) => d.restingHrBpm,
  },
  {
    id: 'deep_sleep_to_hrv',
    labelBase: 'Sueño profundo vs HRV',
    metricA: 'sleepDeepMinutes',
    metricB: 'hrvMs',
    domainA: 'Sueño',
    domainB: 'Recuperación',
    lags: [0, 1],
    getA: (d) => d.sleepDeepMinutes,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'bedtime_to_hrv',
    labelBase: 'Hora de acostarse vs HRV',
    metricA: 'sleepStartAt',
    metricB: 'hrvMs',
    domainA: 'Sueño',
    domainB: 'Recuperación',
    lags: [0, 1],
    getA: (d) => d.bedtimeShifted,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'sleep_to_active',
    labelBase: 'Duración de sueño vs minutos activos',
    metricA: 'sleepMinutes',
    metricB: 'activeMinutes',
    domainA: 'Sueño',
    domainB: 'Actividad',
    lags: [0, 1],
    getA: (d) => d.sleepMinutes,
    getB: (d) => d.activeMinutes,
  },
  {
    id: 'sleep_to_rir',
    labelBase: 'Duración de sueño vs RIR medio',
    metricA: 'sleepMinutes',
    metricB: 'workoutAvgRir',
    domainA: 'Sueño',
    domainB: 'Entrenamiento',
    lags: [0, 1],
    workoutDaysOnly: true,
    getA: (d) => d.sleepMinutes,
    getB: (d) => d.workoutAvgRir,
  },
  {
    id: 'steps_to_sleep',
    labelBase: 'Pasos vs duración de sueño',
    metricA: 'steps',
    metricB: 'sleepMinutes',
    domainA: 'Actividad',
    domainB: 'Sueño',
    lags: [1],
    getA: (d) => d.steps,
    getB: (d) => d.sleepMinutes,
  },
  {
    id: 'kcal_to_deep_sleep',
    labelBase: 'Calorías activas vs sueño profundo',
    metricA: 'activeCaloriesKcal',
    metricB: 'sleepDeepMinutes',
    domainA: 'Actividad',
    domainB: 'Sueño',
    lags: [1],
    getA: (d) => d.activeCaloriesKcal,
    getB: (d) => d.sleepDeepMinutes,
  },
  {
    id: 'energy_to_hrv',
    labelBase: 'Energía percibida vs HRV',
    metricA: 'perceivedEnergy',
    metricB: 'hrvMs',
    domainA: 'Check-in',
    domainB: 'Recuperación',
    lags: [0],
    checkinDaysOnly: true,
    getA: (d) => d.perceivedEnergy,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'energy_to_sleep',
    labelBase: 'Energía percibida vs sueño',
    metricA: 'perceivedEnergy',
    metricB: 'sleepMinutes',
    domainA: 'Check-in',
    domainB: 'Sueño',
    lags: [0],
    checkinDaysOnly: true,
    getA: (d) => d.perceivedEnergy,
    getB: (d) => d.sleepMinutes,
  },
  {
    id: 'stress_to_hrv',
    labelBase: 'Estrés percibido vs HRV',
    metricA: 'perceivedStress',
    metricB: 'hrvMs',
    domainA: 'Check-in',
    domainB: 'Recuperación',
    lags: [1],
    checkinDaysOnly: true,
    getA: (d) => d.perceivedStress,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'stress_to_sleep',
    labelBase: 'Estrés percibido vs sueño',
    metricA: 'perceivedStress',
    metricB: 'sleepMinutes',
    domainA: 'Check-in',
    domainB: 'Sueño',
    lags: [1],
    checkinDaysOnly: true,
    getA: (d) => d.perceivedStress,
    getB: (d) => d.sleepMinutes,
  },
  {
    id: 'presleep_arousal_to_hrv',
    labelBase: 'Activación musical pre-sueño vs HRV',
    metricA: 'preSleepMusicArousal',
    metricB: 'hrvMs',
    domainA: 'Música',
    domainB: 'Recuperación',
    lags: [0],
    musicPreSleepDaysOnly: true,
    getA: (d) => d.preSleepMusicArousal ?? null,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'presleep_energy_to_deep_sleep',
    labelBase: 'Energía musical pre-sueño vs % sueño profundo',
    metricA: 'preSleepMusicEnergy',
    metricB: 'sleepDeepPct',
    domainA: 'Música',
    domainB: 'Sueño',
    lags: [0],
    musicPreSleepDaysOnly: true,
    getA: (d) => d.preSleepMusicEnergy ?? null,
    getB: (d) => d.sleepDeepPct,
  },
  {
    id: 'presleep_bpm_to_rhr',
    labelBase: 'BPM musical pre-sueño vs FC reposo',
    metricA: 'preSleepMusicBpm',
    metricB: 'restingHrBpm',
    domainA: 'Música',
    domainB: 'Recuperación',
    lags: [0],
    musicPreSleepDaysOnly: true,
    getA: (d) => d.preSleepMusicBpm ?? null,
    getB: (d) => d.restingHrBpm,
  },
  {
    id: 'presleep_silence_to_hrv',
    labelBase: 'Silencio antes de dormir vs HRV',
    metricA: 'preSleepSilenceBeforeMin',
    metricB: 'hrvMs',
    domainA: 'Música',
    domainB: 'Recuperación',
    lags: [0],
    getA: (d) => d.preSleepSilenceBeforeMin ?? null,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'presleep_calm_to_hrv',
    labelBase: 'Proporción calma pre-sueño vs HRV',
    metricA: 'preSleepCalmShare',
    metricB: 'hrvMs',
    domainA: 'Música',
    domainB: 'Recuperación',
    lags: [0],
    musicPreSleepDaysOnly: true,
    getA: (d) => d.preSleepCalmShare ?? null,
    getB: (d) => d.hrvMs,
  },
  {
    id: 'workout_music_energy_to_rir',
    labelBase: 'Energía musical en entreno vs RIR medio',
    metricA: 'workoutMusicEnergy',
    metricB: 'workoutAvgRir',
    domainA: 'Música',
    domainB: 'Entrenamiento',
    lags: [0],
    musicWorkoutDaysOnly: true,
    getA: (d) => d.workoutMusicEnergy ?? null,
    getB: (d) => d.workoutAvgRir,
  },
];

function formatLagTag(lagDays: number): string {
  if (lagDays === 0) return 'mismo día';
  return `+${lagDays}d`;
}

export function computeMultiLagCorrelations(params: {
  dailyLogs: HealthDailyRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  rangeEnd: string;
  windowDays?: number;
  timeZone?: string;
  sleepGoalMinutes?: number;
  precomputedDayMap?: Map<string, DayFeatureVector>;
}): CoachCorrelationDTO[] {
  const windowDays = params.windowDays ?? 90;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const byDate =
    params.precomputedDayMap ??
    buildDayFeatureMap({
      dailyLogs: params.dailyLogs,
      workouts: params.workouts,
      dailyCheckins: params.dailyCheckins,
      musicByDate: params.musicByDate,
      startIso,
      endIso: params.rangeEnd,
      timeZone: params.timeZone,
      sleepGoalMinutes: params.sleepGoalMinutes,
    });

  const sortedDates = [...byDate.keys()].sort();
  if (sortedDates.length < 14) return [];

  const firstDate = sortedDates[0]!;
  const spanDays = daysBetweenInclusive(firstDate, params.rangeEnd);
  const workoutDaysCount = [...byDate.values()].filter((d) => d.hasLoadWorkout).length;
  const checkinDaysCount = [...byDate.values()].filter((d) => d.hasCheckin).length;
  const musicPreSleepDaysCount = [...byDate.values()].filter((d) => d.preSleepHasMusic).length;
  const musicWorkoutDaysCount = [...byDate.values()].filter(
    (d) => d.hasLoadWorkout && d.workoutMusicEnergy != null
  ).length;
  const candidates: Array<{
    dto: CoachCorrelationDTO;
    pValue: number;
    nEff: number;
  }> = [];

  const hashSeed = (str: string): number => {
    let h = 2166136261;
    for (let i = 0; i < str.length; i += 1) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h >>> 0) % 1_000_000;
  };

  for (const spec of CORRELATION_SPECS) {
    let best: {
      dto: CoachCorrelationDTO;
      xs: number[];
      ys: number[];
    } | null = null;

    for (const lagDays of spec.lags) {
      const xs: number[] = [];
      const ys: number[] = [];
      const points: CoachCorrelationPointDTO[] = [];

      for (const dateIso of sortedDates) {
        const rowA = byDate.get(dateIso)!;
        const targetIso = shiftDateIso(dateIso, lagDays);
        const rowB = byDate.get(targetIso);
        if (!rowB) continue;
        const a = spec.getA(rowA);
        const b = spec.getB(rowB);
        if (a !== null && b !== null && Number.isFinite(a) && Number.isFinite(b)) {
          xs.push(a);
          ys.push(b);
          points.push({ dateIso: targetIso, x: round1(a), y: round1(b) });
        }
      }

      if (xs.length < 14) continue;
      const denom = spec.workoutDaysOnly
        ? Math.max(14, workoutDaysCount)
        : spec.checkinDaysOnly
          ? Math.max(14, checkinDaysCount)
          : spec.musicPreSleepDaysOnly
            ? Math.max(14, musicPreSleepDaysCount)
            : spec.musicWorkoutDaysOnly
              ? Math.max(14, musicWorkoutDaysCount)
              : Math.max(20, spanDays - lagDays);
      const coverage = round2(Math.min(1, xs.length / denom));
      if (coverage < 0.6) continue;

      const rho = spearmanRho(xs, ys);
      if (rho === null) continue;

      if (
        !best ||
        Math.abs(rho) > Math.abs(best.dto.rho) ||
        (Math.abs(rho) === Math.abs(best.dto.rho) && lagDays < best.dto.lagDays)
      ) {
        best = {
          dto: {
            id: spec.id,
            label: `${spec.labelBase} (${formatLagTag(lagDays)})`,
            metricA: spec.metricA,
            metricB: spec.metricB,
            domainA: spec.domainA,
            domainB: spec.domainB,
            lagDays,
            n: xs.length,
            coverage,
            rho,
            direction: rho >= 0 ? 'positive' : 'negative',
            points,
          },
          xs,
          ys,
        };
      }
    }

    if (best) {
      const nEff = round1(Math.min(effectiveSampleSize(best.xs), effectiveSampleSize(best.ys)));
      if (nEff < 8) continue;
      const perm = circularBlockPermutationTest({
        xs: best.xs,
        ys: best.ys,
        permutations: 200,
        seed: hashSeed(`${spec.id}:${best.dto.lagDays}`),
      });
      if (perm.pValue === null) continue;
      candidates.push({
        dto: {
          ...best.dto,
          pValue: perm.pValue,
          nEff,
        },
        pValue: perm.pValue,
        nEff,
      });
    }
  }

  if (candidates.length === 0) return [];
  const fdr = benjaminiHochberg(
    candidates.map((c) => c.pValue),
    0.15
  );
  const filtered: CoachCorrelationDTO[] = [];
  for (let i = 0; i < candidates.length; i += 1) {
    const c = candidates[i]!;
    if (Math.abs(c.dto.rho) < 0.3) continue;
    const qValue = fdr.adjustedPValues[i] ?? null;
    const passesRigor = qValue !== null && qValue <= 0.15 && c.pValue <= 0.05;
    if (!passesRigor) continue;
    filtered.push({
      ...c.dto,
      qValue,
    });
  }

  return filtered.sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho) || b.n - a.n);
}

function buildComparison(params: {
  id: string;
  preset: CoachConditionedComparisonDTO['preset'];
  title: string;
  conditionALabel: string;
  conditionBLabel: string;
  metricLabel: string;
  unit: string;
  valsA: number[];
  valsB: number[];
  roundFn?: (n: number) => number;
  highlightThresholdAbs?: number;
  highlightThresholdPct?: number;
  interpretFn: (meanA: number, meanB: number, delta: number, deltaPct: number | null) => string;
}): CoachConditionedComparisonDTO | null {
  const { valsA, valsB } = params;
  if (valsA.length < 5 || valsB.length < 5 || valsA.length + valsB.length < 14) {
    return null;
  }
  const roundFn = params.roundFn ?? round1;
  const meanA = roundFn(mean(valsA)!);
  const meanB = roundFn(mean(valsB)!);
  const delta = roundFn(meanA - meanB);
  const deltaPct = Math.abs(meanB) > 1e-6 ? round1(((meanA - meanB) / Math.abs(meanB)) * 100) : null;

  const absHit =
    params.highlightThresholdAbs != null && Math.abs(delta) >= params.highlightThresholdAbs;
  const pctHit =
    params.highlightThresholdPct != null &&
    deltaPct != null &&
    Math.abs(deltaPct) >= params.highlightThresholdPct;

  const mw = mannWhitneyUTest(valsA, valsB);
  const pValue = mw?.pValue ?? null;
  const sigPass = pValue === null || pValue <= 0.1;

  return {
    id: params.id,
    preset: params.preset,
    title: params.title,
    conditionALabel: params.conditionALabel,
    conditionBLabel: params.conditionBLabel,
    nA: valsA.length,
    nB: valsB.length,
    metricLabel: params.metricLabel,
    unit: params.unit,
    meanA,
    meanB,
    delta,
    deltaPct,
    highlight: Boolean((absHit || pctHit) && sigPass),
    pValue,
    interpretation: params.interpretFn(meanA, meanB, delta, deltaPct),
  };
}

export function computeConditionedComparisons(params: {
  dailyLogs: HealthDailyRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  musicByDate?: Map<string, DailyMusicFeatures>;
  tagLabels?: Record<string, string>;
  goals: CoachGoals;
  rangeEnd: string;
  windowDays?: number;
  timeZone?: string;
  precomputedDayMap?: Map<string, DayFeatureVector>;
}): CoachConditionedComparisonDTO[] {
  const windowDays = params.windowDays ?? 90;
  const startIso = shiftDateIso(params.rangeEnd, -(windowDays - 1));
  const byDate =
    params.precomputedDayMap ??
    buildDayFeatureMap({
      dailyLogs: params.dailyLogs,
      workouts: params.workouts,
      dailyCheckins: params.dailyCheckins,
      musicByDate: params.musicByDate,
      startIso,
      endIso: params.rangeEnd,
      timeZone: params.timeZone,
      sleepGoalMinutes: params.goals.sleepMinutes,
    });

  const allDays = [...byDate.values()].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  if (allDays.length < 14) return [];

  const out: CoachConditionedComparisonDTO[] = [];

  // 1. High load day vs rest day -> HRV & RHR at +24h / +48h
  const loadValues = allDays
    .filter((d) => d.hasLoadWorkout && (d.trainingLoad ?? 0) > 0)
    .map((d) => d.trainingLoad!);
  const loadMedian = median(loadValues);
  if (loadMedian !== null) {
    const hrvLoad24: number[] = [];
    const hrvRest24: number[] = [];
    const rhrLoad24: number[] = [];
    const rhrRest24: number[] = [];
    const hrvLoad48: number[] = [];
    const hrvRest48: number[] = [];

    for (const d of allDays) {
      const isHighLoad = d.hasLoadWorkout && (d.trainingLoad ?? 0) >= loadMedian;
      const isRest = !d.hasLoadWorkout;
      if (!isHighLoad && !isRest) continue;

      const next1 = byDate.get(shiftDateIso(d.dateIso, 1));
      const next2 = byDate.get(shiftDateIso(d.dateIso, 2));
      if (next1?.hrvMs != null) (isHighLoad ? hrvLoad24 : hrvRest24).push(next1.hrvMs);
      if (next1?.restingHrBpm != null) (isHighLoad ? rhrLoad24 : rhrRest24).push(next1.restingHrBpm);
      if (next2?.hrvMs != null) (isHighLoad ? hrvLoad48 : hrvRest48).push(next2.hrvMs);
    }

    const c1 = buildComparison({
      id: 'post_load_hrv_24h',
      preset: 'assimilation',
      title: 'HRV a +24 h tras entreno exigente vs descanso',
      conditionALabel: 'Día de carga alta',
      conditionBLabel: 'Día sin entreno',
      metricLabel: 'HRV +24h',
      unit: 'ms',
      valsA: hrvLoad24,
      valsB: hrvRest24,
      highlightThresholdPct: 4,
      interpretFn: (_a, _b, delta, pct) =>
        delta < 0
          ? `Tras sesiones exigentes tu HRV baja ${Math.abs(delta)} ms (${pct ?? 0}%) al día siguiente.`
          : `Tras sesiones exigentes tu HRV se mantiene o sube (+${delta} ms) al día siguiente.`,
    });
    if (c1) out.push(c1);

    const c2 = buildComparison({
      id: 'post_load_rhr_24h',
      preset: 'assimilation',
      title: 'FC reposo a +24 h tras entreno exigente vs descanso',
      conditionALabel: 'Día de carga alta',
      conditionBLabel: 'Día sin entreno',
      metricLabel: 'FC reposo +24h',
      unit: 'ppm',
      valsA: rhrLoad24,
      valsB: rhrRest24,
      roundFn: round1,
      highlightThresholdAbs: 1.5,
      interpretFn: (_a, _b, delta) =>
        delta > 0
          ? `La FC en reposo sube +${delta} ppm a las 24 h de sesiones intensas.`
          : `La FC en reposo no muestra repunte (+${delta} ppm) tras carga alta.`,
    });
    if (c2) out.push(c2);

    const c3 = buildComparison({
      id: 'post_load_hrv_48h',
      preset: 'assimilation',
      title: 'HRV a +48 h tras entreno exigente vs descanso',
      conditionALabel: 'Día de carga alta',
      conditionBLabel: 'Día sin entreno',
      metricLabel: 'HRV +48h',
      unit: 'ms',
      valsA: hrvLoad48,
      valsB: hrvRest48,
      highlightThresholdPct: 4,
      interpretFn: (_a, _b, delta) =>
        delta < 0
          ? `A las 48 h la HRV aún permanece ${Math.abs(delta)} ms por debajo de días tras descanso.`
          : `A las 48 h la HRV recupera por completo (${delta >= 0 ? `+${delta}` : delta} ms).`,
    });
    if (c3) out.push(c3);
  }

  // 2. preWorkout on day D vs sleep recorded on morning D+1
  const preSleepDur: number[] = [];
  const noPreSleepDur: number[] = [];
  const preDeepPct: number[] = [];
  const noPreDeepPct: number[] = [];
  const preBedtime: number[] = [];
  const noPreBedtime: number[] = [];
  let afternoonPreCount = 0;

  for (const d of allDays) {
    const nextNight = byDate.get(shiftDateIso(d.dateIso, 1));
    if (!nextNight) continue;
    if (d.hasPreWorkout && d.hasAfternoonPreWorkout) afternoonPreCount += 1;

    if (nextNight.sleepMinutes != null) {
      (d.hasPreWorkout ? preSleepDur : noPreSleepDur).push(nextNight.sleepMinutes);
    }
    if (nextNight.sleepDeepPct != null) {
      (d.hasPreWorkout ? preDeepPct : noPreDeepPct).push(nextNight.sleepDeepPct);
    }
    if (nextNight.bedtimeShifted != null) {
      (d.hasPreWorkout ? preBedtime : noPreBedtime).push(nextNight.bedtimeShifted);
    }
  }

  const preTag =
    afternoonPreCount > 0 ? `Días con pre-entreno (${afternoonPreCount} de tarde)` : 'Días con pre-entreno';

  const cPreDur = buildComparison({
    id: 'preworkout_sleep_duration',
    preset: 'sleep_autonomic',
    title: 'Duración de sueño esa noche según uso de pre-entreno',
    conditionALabel: preTag,
    conditionBLabel: 'Días sin pre-entreno',
    metricLabel: 'Sueño esa noche',
    unit: 'min',
    valsA: preSleepDur,
    valsB: noPreSleepDur,
    roundFn: Math.round,
    highlightThresholdAbs: 20,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `Los días con pre-entreno duermes ${Math.abs(delta)} min menos esa noche.`
        : `No se observa recorte de sueño (${delta >= 0 ? `+${delta}` : delta} min) con pre-entreno.`,
  });
  if (cPreDur) out.push(cPreDur);

  const cPreDeep = buildComparison({
    id: 'preworkout_deep_pct',
    preset: 'sleep_autonomic',
    title: 'Sueño profundo esa noche según uso de pre-entreno',
    conditionALabel: preTag,
    conditionBLabel: 'Días sin pre-entreno',
    metricLabel: '% sueño profundo',
    unit: '%',
    valsA: preDeepPct,
    valsB: noPreDeepPct,
    highlightThresholdAbs: 2.5,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `El porcentaje de sueño profundo baja ${Math.abs(delta)} puntos tras usar pre-entreno.`
        : `El porcentaje de sueño profundo se mantiene (${delta >= 0 ? `+${delta}` : delta} pp).`,
  });
  if (cPreDeep) out.push(cPreDeep);

  const cPreBed = buildComparison({
    id: 'preworkout_bedtime',
    preset: 'sleep_autonomic',
    title: 'Desfase en hora de acostarse tras días con pre-entreno',
    conditionALabel: preTag,
    conditionBLabel: 'Días sin pre-entreno',
    metricLabel: 'Minutos respecto a 00:00',
    unit: 'min',
    valsA: preBedtime.map((v) => v - 1440),
    valsB: noPreBedtime.map((v) => v - 1440),
    roundFn: Math.round,
    highlightThresholdAbs: 25,
    interpretFn: (_a, _b, delta) => {
      if (delta > 0) return `Tiendes a acostarte ${delta} min más tarde los días con pre-entreno.`;
      if (delta < 0) return `Te acuestas ${Math.abs(delta)} min antes los días con pre-entreno.`;
      return 'Hora de acostarse idéntica con o sin pre-entreno.';
    },
  });
  if (cPreBed) {
    out.push(cPreBed);
  }

  // 3. Sleep >= goal vs Sleep < goal - 30 -> morning HRV & workout RIR
  const shortCutoff = Math.max(120, params.goals.sleepMinutes - 30);
  const hrvShortSleep: number[] = [];
  const hrvGoalSleep: number[] = [];
  const rirShortSleep: number[] = [];
  const rirGoalSleep: number[] = [];

  for (const d of allDays) {
    if (d.sleepMinutes == null) continue;
    const isShort = d.sleepMinutes < shortCutoff;
    const isGoal = d.sleepMinutes >= params.goals.sleepMinutes;
    if (!isShort && !isGoal) continue;

    if (d.hrvMs != null) (isShort ? hrvShortSleep : hrvGoalSleep).push(d.hrvMs);
    if (d.workoutAvgRir != null) (isShort ? rirShortSleep : rirGoalSleep).push(d.workoutAvgRir);
  }

  const cSleepHrv = buildComparison({
    id: 'sleep_goal_next_hrv',
    preset: 'sleep_autonomic',
    title: 'HRV matutina tras noches cortas vs objetivo cumplido',
    conditionALabel: `Sueño < ${Math.round(shortCutoff / 60 * 10) / 10} h`,
    conditionBLabel: `Sueño ≥ ${Math.round(params.goals.sleepMinutes / 60 * 10) / 10} h`,
    metricLabel: 'HRV matutina',
    unit: 'ms',
    valsA: hrvShortSleep,
    valsB: hrvGoalSleep,
    highlightThresholdPct: 4,
    interpretFn: (_a, _b, delta, pct) =>
      delta < 0
        ? `Dormir por debajo del objetivo coincide con una HRV ${Math.abs(delta)} ms menor (${pct ?? 0}%).`
        : `La HRV matutina apenas varía (${delta >= 0 ? `+${delta}` : delta} ms) según duración del sueño.`,
  });
  if (cSleepHrv) out.push(cSleepHrv);

  const cSleepRir = buildComparison({
    id: 'sleep_debt_workout_rir',
    preset: 'sleep_autonomic',
    title: 'RIR medio en entreno tras noches cortas vs descansadas',
    conditionALabel: `Sueño < ${Math.round(shortCutoff / 60 * 10) / 10} h`,
    conditionBLabel: `Sueño ≥ ${Math.round(params.goals.sleepMinutes / 60 * 10) / 10} h`,
    metricLabel: 'RIR medio',
    unit: 'RIR',
    valsA: rirShortSleep,
    valsB: rirGoalSleep,
    roundFn: round2,
    highlightThresholdAbs: 0.4,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `Con sueño corto entrenas más cerca del fallo (${delta} RIR).`
        : `Incluso con sueño corto mantienes ${delta > 0 ? `+${delta}` : delta} RIR frente a días descansados.`,
  });
  if (cSleepRir) out.push(cSleepRir);

  // 4. Bedtime regularity (> +45 min late vs <= +30 min around personal median) -> HRV
  const bedtimeVals = allDays
    .map((d) => d.bedtimeShifted)
    .filter((v): v is number => v !== null);
  const medBedtime = median(bedtimeVals);
  if (medBedtime !== null) {
    const hrvLate: number[] = [];
    const hrvRegular: number[] = [];
    for (const d of allDays) {
      if (d.bedtimeShifted == null || d.hrvMs == null) continue;
      if (d.bedtimeShifted > medBedtime + 45) hrvLate.push(d.hrvMs);
      else if (d.bedtimeShifted <= medBedtime + 30) hrvRegular.push(d.hrvMs);
    }
    const cReg = buildComparison({
      id: 'bedtime_regularity_hrv',
      preset: 'sleep_autonomic',
      title: 'HRV matutina al acostarse tarde (> +45 min) vs horario habitual',
      conditionALabel: 'Acostarse > +45 min tarde',
      conditionBLabel: 'Horario habitual',
      metricLabel: 'HRV matutina',
      unit: 'ms',
      valsA: hrvLate,
      valsB: hrvRegular,
      highlightThresholdPct: 4,
      interpretFn: (_a, _b, delta, pct) =>
        delta < 0
          ? `Acostarte > 45 min más tarde de tu mediana reduce tu HRV en ${Math.abs(delta)} ms (${pct ?? 0}%).`
          : `Acostarte tarde no penaliza significativamente tu HRV (${delta >= 0 ? `+${delta}` : delta} ms).`,
    });
    if (cReg) out.push(cReg);
  }

  // 5. Dynamic daily tag comparisons (excluding 'pre_workout', which already has dedicated cards above)
  const checkinDays = allDays.filter((d) => d.hasCheckin);
  const tagSlugs = new Set<string>();
  for (const d of checkinDays) {
    for (const slug of d.tags) {
      if (slug !== 'pre_workout') tagSlugs.add(slug);
    }
  }

  for (const slug of [...tagSlugs].sort()) {
    const tagLabel = params.tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
    const isBedtimeSensitive = (BEDTIME_SENSITIVE_TAG_SLUGS as readonly string[]).includes(slug);
    const hrvWith: number[] = [];
    const hrvWithout: number[] = [];
    const rhrWith: number[] = [];
    const rhrWithout: number[] = [];
    const sleepWith: number[] = [];
    const sleepWithout: number[] = [];
    const deepWith: number[] = [];
    const deepWithout: number[] = [];
    const bedtimeWith: number[] = [];
    const bedtimeWithout: number[] = [];
    const rirWith: number[] = [];
    const rirWithout: number[] = [];

    for (const d of checkinDays) {
      const hasTag = d.tagSet.has(slug);
      const next = byDate.get(shiftDateIso(d.dateIso, 1));
      if (next?.hrvMs != null) (hasTag ? hrvWith : hrvWithout).push(next.hrvMs);
      if (next?.restingHrBpm != null) (hasTag ? rhrWith : rhrWithout).push(next.restingHrBpm);
      if (next?.sleepMinutes != null) (hasTag ? sleepWith : sleepWithout).push(next.sleepMinutes);
      if (next?.sleepDeepPct != null) (hasTag ? deepWith : deepWithout).push(next.sleepDeepPct);
      if (isBedtimeSensitive && next?.bedtimeShifted != null) {
        (hasTag ? bedtimeWith : bedtimeWithout).push(next.bedtimeShifted);
      }
      if (d.workoutAvgRir != null) (hasTag ? rirWith : rirWithout).push(d.workoutAvgRir);
    }

    const candidates: Array<CoachConditionedComparisonDTO | null> = [
      buildComparison({
        id: `tag_${slug}_hrv`,
        preset: 'assimilation',
        title: `HRV +24 h según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'HRV +24h',
        unit: 'ms',
        valsA: hrvWith,
        valsB: hrvWithout,
        highlightThresholdPct: 4,
        interpretFn: (_a, _b, delta, pct) =>
          delta < 0
            ? `Tras días con "${tagLabel}", tu HRV al día siguiente baja ${Math.abs(delta)} ms (${pct ?? 0}%).`
            : `Tras días con "${tagLabel}", tu HRV al día siguiente sube +${delta} ms (${pct ?? 0}%).`,
      }),
      buildComparison({
        id: `tag_${slug}_rhr`,
        preset: 'assimilation',
        title: `FC reposo +24 h según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'FC reposo +24h',
        unit: 'ppm',
        valsA: rhrWith,
        valsB: rhrWithout,
        roundFn: round1,
        highlightThresholdAbs: 1.5,
        interpretFn: (_a, _b, delta) =>
          delta > 0
            ? `Los días con "${tagLabel}" elevan tu FC en reposo +${delta} ppm al día siguiente.`
            : `Los días con "${tagLabel}" reducen tu FC en reposo ${delta} ppm al día siguiente.`,
      }),
      buildComparison({
        id: `tag_${slug}_sleep`,
        preset: 'sleep_autonomic',
        title: `Duración de sueño según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'Sueño esa noche',
        unit: 'min',
        valsA: sleepWith,
        valsB: sleepWithout,
        roundFn: Math.round,
        highlightThresholdAbs: 20,
        interpretFn: (_a, _b, delta) =>
          delta < 0
            ? `Con "${tagLabel}" duermes ${Math.abs(delta)} min menos esa noche.`
            : `Con "${tagLabel}" duermes +${delta} min más esa noche.`,
      }),
      buildComparison({
        id: `tag_${slug}_deep_pct`,
        preset: 'sleep_autonomic',
        title: `Sueño profundo según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: '% sueño profundo',
        unit: '%',
        valsA: deepWith,
        valsB: deepWithout,
        highlightThresholdAbs: 2.5,
        interpretFn: (_a, _b, delta) =>
          delta < 0
            ? `Con "${tagLabel}" el % de sueño profundo cae ${Math.abs(delta)} puntos.`
            : `Con "${tagLabel}" el % de sueño profundo sube +${delta} puntos.`,
      }),
      buildComparison({
        id: `tag_${slug}_rir`,
        preset: 'strength_volume',
        title: `RIR medio en entreno según etiqueta "${tagLabel}"`,
        conditionALabel: `Días con ${tagLabel}`,
        conditionBLabel: `Check-ins sin ${tagLabel}`,
        metricLabel: 'RIR medio',
        unit: 'RIR',
        valsA: rirWith,
        valsB: rirWithout,
        roundFn: round2,
        highlightThresholdAbs: 0.4,
        interpretFn: (_a, _b, delta) =>
          delta < 0
            ? `Los días con "${tagLabel}" entrenas más cerca del fallo (${delta} RIR).`
            : `Los días con "${tagLabel}" entrenas con +${delta} RIR de margen.`,
      }),
    ];

    if (isBedtimeSensitive) {
      candidates.push(
        buildComparison({
          id: `tag_${slug}_bedtime`,
          preset: 'sleep_autonomic',
          title: `Desfase en hora de acostarse según etiqueta "${tagLabel}"`,
          conditionALabel: `Días con ${tagLabel}`,
          conditionBLabel: `Check-ins sin ${tagLabel}`,
          metricLabel: 'Minutos respecto a 00:00',
          unit: 'min',
          valsA: bedtimeWith.map((v) => v - 1440),
          valsB: bedtimeWithout.map((v) => v - 1440),
          roundFn: Math.round,
          highlightThresholdAbs: 25,
          interpretFn: (_a, _b, delta) => {
            if (delta > 0) return `Con "${tagLabel}" tiendes a acostarte ${delta} min más tarde.`;
            if (delta < 0) return `Con "${tagLabel}" te acuestas ${Math.abs(delta)} min antes.`;
            return `Hora de acostarse idéntica con o sin "${tagLabel}".`;
          },
        })
      );
    }

    for (const c of candidates) {
      if (c && c.highlight) out.push(c);
    }
  }

  // 6. High perceived stress (>=4) vs low/normal (<=2) -> HRV & sleep (+1d)
  const hrvHighStress: number[] = [];
  const hrvLowStress: number[] = [];
  const sleepHighStress: number[] = [];
  const sleepLowStress: number[] = [];
  for (const d of checkinDays) {
    if (d.perceivedStress == null) continue;
    const isHigh = d.perceivedStress >= 4;
    const isLow = d.perceivedStress <= 2;
    if (!isHigh && !isLow) continue;
    const next = byDate.get(shiftDateIso(d.dateIso, 1));
    if (next?.hrvMs != null) (isHigh ? hrvHighStress : hrvLowStress).push(next.hrvMs);
    if (next?.sleepMinutes != null) (isHigh ? sleepHighStress : sleepLowStress).push(next.sleepMinutes);
  }
  const cStressHrv = buildComparison({
    id: 'perceived_stress_hrv',
    preset: 'assimilation',
    title: 'HRV +24 h tras días de estrés alto (≥ 4/5) vs bajo (≤ 2/5)',
    conditionALabel: 'Estrés percibido ≥ 4',
    conditionBLabel: 'Estrés percibido ≤ 2',
    metricLabel: 'HRV +24h',
    unit: 'ms',
    valsA: hrvHighStress,
    valsB: hrvLowStress,
    highlightThresholdPct: 4,
    interpretFn: (_a, _b, delta, pct) =>
      delta < 0
        ? `Tras días de estrés percibido alto tu HRV cae ${Math.abs(delta)} ms (${pct ?? 0}%).`
        : `Tu HRV apenas se resiente (+${delta} ms) tras días de estrés percibido alto.`,
  });
  if (cStressHrv && cStressHrv.highlight) out.push(cStressHrv);

  const cStressSleep = buildComparison({
    id: 'perceived_stress_sleep',
    preset: 'sleep_autonomic',
    title: 'Duración de sueño tras días de estrés alto (≥ 4/5) vs bajo (≤ 2/5)',
    conditionALabel: 'Estrés percibido ≥ 4',
    conditionBLabel: 'Estrés percibido ≤ 2',
    metricLabel: 'Sueño esa noche',
    unit: 'min',
    valsA: sleepHighStress,
    valsB: sleepLowStress,
    roundFn: Math.round,
    highlightThresholdAbs: 20,
    interpretFn: (_a, _b, delta) =>
      delta < 0
        ? `Con estrés percibido alto duermes ${Math.abs(delta)} min menos esa noche.`
        : `La duración del sueño se mantiene (${delta >= 0 ? `+${delta}` : delta} min) en días de estrés alto.`,
  });
  if (cStressSleep && cStressSleep.highlight) out.push(cStressSleep);

  return out;
}
