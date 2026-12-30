import { CLIMBING_COLOR_IDS, CLIMBING_LEVEL_BY_ID } from '../../src/shared/climbing.js';
import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
} from '../../src/shared/checkins.js';
import { clamp, round1, round2 } from '../../src/shared/math.js';
import type {
  DailyDiscomfortMap,
  DiscomfortZoneId,
  MuscleGroup,
  WorkoutPerceivedDifficulty,
} from '../../src/shared/types.js';
import { PHYSIOLOGY } from './physiology-constants.js';
import type { SeededRng } from './rng.js';
import type {
  ExerciseSeedDef,
  LatentPhysiologyState,
  SimulatedClimbingRouteRecord,
  SimulatedSetRecord,
} from './types.js';

export const ALL_MUSCLE_GROUPS: readonly MuscleGroup[] = [
  'chest',
  'back',
  'shoulders',
  'biceps',
  'triceps',
  'forearms',
  'quads',
  'hamstrings',
  'glutes',
  'calves',
  'core',
  'other',
];

export function createInitialLatentState(params: {
  startDateIso: string;
  baselineHrvMs: number;
  baselineRhrBpm: number;
  initialLeanMassKg: number;
  initialFatMassKg: number;
  exercises: ReadonlyArray<ExerciseSeedDef>;
}): LatentPhysiologyState {
  const muscles = {} as Record<MuscleGroup, { fitness: number; fatigue: number }>;
  for (const mg of ALL_MUSCLE_GROUPS) {
    muscles[mg] = { fitness: 0, fatigue: 0 };
  }
  const tendonIrritation = {} as Record<DiscomfortZoneId, number>;
  for (const z of DISCOMFORT_ZONE_IDS) {
    tendonIrritation[z] = 0;
  }
  const exerciseBase1RmKg = new Map<string, number>();
  for (const ex of params.exercises) {
    exerciseBase1RmKg.set(ex.slug, ex.baseTrue1RmKg);
  }
  return {
    dayIndex: 0,
    dateIso: params.startDateIso,
    muscles,
    systemicFatigue: 0,
    tendonIrritation,
    prevLogHrv: Math.log(Math.max(15, params.baselineHrvMs)),
    prevRhrBpm: params.baselineRhrBpm,
    leanMassKg: params.initialLeanMassKg,
    fatMassKg: params.initialFatMassKg,
    inflammationWaterKg: 0,
    glycogenWaterKg: 0,
    sodiumWaterKg: 0,
    latestTrueSleepMin: 450,
    latestViralLoad: 0,
    exerciseBase1RmKg,
    lastSessionByExercise: new Map(),
    routineCursor: 0,
    daysSinceIllnessEnd: null,
    reentrySessionsRemaining: 0,
    pendingLegEdemaKg: 0,
  };
}

/**
 * Decaimiento diario de fitness (tau = 35d), fatiga muscular (tau = 1.8..3.0d)
 * y micro-trauma tendinoso.
 */
export function decayBiomechanicsOneDay(
  state: LatentPhysiologyState,
  exogenousStrengthDriftRatePerDay = 0
): void {
  const B = PHYSIOLOGY.banister;
  for (const mg of ALL_MUSCLE_GROUPS) {
    const m = state.muscles[mg];
    const tauFat = B.muscleFatigueTauDays[mg] ?? 2.2;
    m.fitness = Math.max(0, m.fitness * Math.exp(-1 / B.tauFitnessDays));
    m.fatigue = Math.max(0, m.fatigue * Math.exp(-1 / tauFat));
  }
  for (const z of DISCOMFORT_ZONE_IDS) {
    state.tendonIrritation[z] = Math.max(
      0,
      state.tendonIrritation[z] * Math.exp(-1 / PHYSIOLOGY.biomechanics.tendonDecayDays)
    );
  }
  if (exogenousStrengthDriftRatePerDay !== 0) {
    for (const [slug, val] of state.exerciseBase1RmKg.entries()) {
      state.exerciseBase1RmKg.set(slug, val * (1 + exogenousStrengthDriftRatePerDay));
    }
  }
}

function getZonePainPenalty(state: LatentPhysiologyState, mg: MuscleGroup): number {
  let maxIrr = 0;
  for (const z of DISCOMFORT_ZONE_IDS) {
    if (DISCOMFORT_ZONE_BY_ID[z].affectedMuscles.includes(mg)) {
      if (state.tendonIrritation[z] > maxIrr) maxIrr = state.tendonIrritation[z];
    }
  }
  if (maxIrr < PHYSIOLOGY.biomechanics.tendonModerateThreshold) return 0;
  return Math.min(0.18, (maxIrr - PHYSIOLOGY.biomechanics.tendonModerateThreshold) * 0.25);
}

export function computeTrueExercise1RmKg(
  state: LatentPhysiologyState,
  ex: ExerciseSeedDef
): number {
  const base = state.exerciseBase1RmKg.get(ex.slug) ?? ex.baseTrue1RmKg;
  const B = PHYSIOLOGY.banister;
  const prim = state.muscles[ex.muscleGroup];
  const synFat =
    ex.secondaryMuscles.length > 0
      ? ex.secondaryMuscles.reduce((acc, m) => acc + state.muscles[m].fatigue, 0) /
        ex.secondaryMuscles.length
      : 0;
  const painPenalty = getZonePainPenalty(state, ex.muscleGroup);
  const multiplier = clamp(
    1 +
      B.fitnessCapacityGainScale * prim.fitness -
      B.muscleFatigueCapacityLossScale * prim.fatigue -
      B.synergistFatigueCapacityLossScale * synFat -
      B.systemicFatigueCapacityLossScale * state.systemicFatigue -
      painPenalty,
    0.55,
    1.85
  );
  return round2(base * multiplier);
}

/**
 * Curva inversa de Brzycki (deliberadamente distinta a la fórmula Epley que usa Petao):
 * r_max = 37 - 36 * (W / C_real) para cargas >= 72 %, con extensión hiperbólica suave.
 */
export function brzyckiMaxReps(weightKg: number, true1RmKg: number): number {
  if (true1RmKg <= 0 || weightKg <= 0) return 12;
  const ratio = weightKg / true1RmKg;
  if (ratio >= 1.0) return 0;
  if (ratio >= 0.72) {
    return Math.max(1, 37 - 36 * ratio);
  }
  // Extensión suave para cargas ligeras (evita que Brzycki explote en >= 37 reps)
  const at72 = 37 - 36 * 0.72; // ~11.08
  return at72 * Math.pow(0.72 / Math.max(0.25, ratio), 1.32);
}

function reportRir(
  trueRir: number,
  mode: 'exact' | 'noisy' | 'omit',
  rng: SeededRng
): number | null {
  if (mode === 'omit') return null;
  if (mode === 'exact') return Math.max(0, Math.round(trueRir * 2) / 2);
  return Math.max(0, Math.round(trueRir + rng.normal(0, 0.85)));
}

export function performStrengthExerciseBlock(params: {
  state: LatentPhysiologyState;
  ex: ExerciseSeedDef;
  targetSets: number;
  targetWeightKg: number;
  targetRir: number;
  rirReportingMode: 'exact' | 'noisy' | 'omit';
  rng: SeededRng;
}): SimulatedSetRecord[] {
  const { state, ex, targetSets, targetWeightKg, targetRir, rirReportingMode, rng } = params;
  const sets: SimulatedSetRecord[] = [];
  const baseReal1Rm = computeTrueExercise1RmKg(state, ex);
  let cumulativeDrop = 0;

  for (let i = 1; i <= targetSets; i += 1) {
    const noiseFactor = 1 + rng.normal(0, PHYSIOLOGY.biomechanics.setNoiseCv);
    const setCap = Math.max(1, baseReal1Rm * (1 - cumulativeDrop) * noiseFactor);

    let reps = 8;
    let weightKg = targetWeightKg;
    let trueRir = targetRir;

    if (ex.loadMode === 'bodyweight') {
      const baseReps = (ex.baseBodyweightReps ?? 8) * (setCap / Math.max(1, ex.baseTrue1RmKg));
      const maxReps = Math.max(2, Math.round(baseReps));
      reps = Math.max(1, Math.round(maxReps - targetRir));
      trueRir = Math.max(0, maxReps - reps);
      weightKg = 0;
    } else if (ex.loadMode === 'assisted') {
      const effLoad = Math.max(15, state.leanMassKg + state.fatMassKg - weightKg);
      const maxReps = brzyckiMaxReps(effLoad, setCap);
      reps = Math.max(1, Math.round(maxReps - targetRir));
      trueRir = Math.max(0, Math.round((maxReps - reps) * 10) / 10);
    } else if (ex.loadMode === 'custom_number') {
      const level = Math.max(1, Math.round(weightKg));
      weightKg = level;
      const effLoad = level * 5;
      const maxReps = brzyckiMaxReps(effLoad, setCap);
      reps = Math.max(1, Math.round(maxReps - targetRir));
      trueRir = Math.max(0, Math.round((maxReps - reps) * 10) / 10);
    } else {
      weightKg = Math.max(2.5, round2(Math.round(weightKg / 1.25) * 1.25));
      const maxReps = brzyckiMaxReps(weightKg, setCap);
      reps = Math.max(1, Math.round(maxReps - targetRir));
      trueRir = Math.max(0, Math.round((maxReps - reps) * 10) / 10);
    }

    const isFailure = trueRir <= 0.25 && targetRir <= 0.5;
    sets.push({
      exerciseSlug: ex.slug,
      equipment: ex.equipment,
      setNumber: i,
      setType: isFailure ? 'failure' : 'normal',
      weightKg,
      loadLabel: ex.loadMode === 'options' ? (ex.loadOptions?.[0] ?? null) : null,
      reps,
      trueRir,
      reportedRir: reportRir(trueRir, rirReportingMode, rng),
      isCompleted: true,
    });

    cumulativeDrop +=
      trueRir <= 1
        ? PHYSIOLOGY.biomechanics.intraSetDropNearFailure
        : PHYSIOLOGY.biomechanics.intraSetDropConservative;
  }

  return sets;
}

/**
 * Aplica el impulso mecánico y metabólico real de una sesión de fuerza sobre la Planta.
 */
export function applyStrengthWorkoutImpulse(params: {
  state: LatentPhysiologyState;
  sets: ReadonlyArray<SimulatedSetRecord>;
  exerciseCatalog: ReadonlyMap<string, ExerciseSeedDef>;
}): { loadScore: number; difficulty: WorkoutPerceivedDifficulty } {
  const { state, sets, exerciseCatalog } = params;
  const B = PHYSIOLOGY.banister;
  const Bio = PHYSIOLOGY.biomechanics;

  const doseByMuscle = new Map<MuscleGroup, number>();
  let totalLoad = 0;
  let failureSets = 0;
  let minRir = Infinity;
  let touchesLowerBodyHeavy = false;

  for (const s of sets) {
    if (!s.isCompleted || s.setType === 'warmup') continue;
    const ex = exerciseCatalog.get(s.exerciseSlug);
    if (!ex) continue;

    const effFactor = s.trueRir <= 0.5 ? 1.15 : s.trueRir <= 2 ? 1.0 : 0.8;
    if (s.trueRir <= 0.5) failureSets += 1;
    if (s.trueRir < minRir) minRir = s.trueRir;

    doseByMuscle.set(ex.muscleGroup, (doseByMuscle.get(ex.muscleGroup) ?? 0) + effFactor);
    for (const sec of ex.secondaryMuscles) {
      doseByMuscle.set(sec, (doseByMuscle.get(sec) ?? 0) + effFactor * 0.45);
    }

    if (ex.muscleGroup === 'quads' || ex.muscleGroup === 'hamstrings' || ex.muscleGroup === 'glutes') {
      touchesLowerBodyHeavy = true;
    }

    totalLoad += 2.2 * effFactor;

    // Micro-trauma articular si se abusa del fallo
    for (const z of DISCOMFORT_ZONE_IDS) {
      if (!DISCOMFORT_ZONE_BY_ID[z].affectedMuscles.includes(ex.muscleGroup)) continue;
      const failMult = s.trueRir <= 0.5 ? Bio.tendonFailureMultiplier : s.trueRir >= 3 ? 0.55 : 0.85;
      state.tendonIrritation[z] += Bio.tendonLoadPerHardSet * 0.45 * failMult;
    }
  }

  for (const [mg, dose] of doseByMuscle.entries()) {
    const m = state.muscles[mg];
    m.fitness += B.fitnessGainPerLogDose * Math.log(1 + dose / B.doseRefSets);
    m.fatigue += B.muscleFatigueGainPerSet * dose;
  }

  state.systemicFatigue += totalLoad * B.systemicFatiguePerLoadUnit;

  // Retención inflamatoria post-entrenamiento pesado de tren inferior (pico 24-48h)
  if (touchesLowerBodyHeavy) {
    state.pendingLegEdemaKg = Math.min(1.4, state.pendingLegEdemaKg + PHYSIOLOGY.body.legInflammationGainKg);
  }

  const difficulty: WorkoutPerceivedDifficulty =
    failureSets >= 4 || minRir <= 0
      ? 'max_effort'
      : failureSets >= 1 || minRir <= 1
        ? 'hard'
        : minRir >= 3.5
          ? 'easy'
          : 'just_right';

  return { loadScore: round1(totalLoad), difficulty };
}

export function performClimbingSession(params: {
  state: LatentPhysiologyState;
  rng: SeededRng;
}): { routes: SimulatedClimbingRouteRecord[]; loadScore: number } {
  const { state, rng } = params;
  const routes: SimulatedClimbingRouteRecord[] = [];
  const bw = Math.max(45, state.leanMassKg + state.fatMassKg);
  const pullFit = (state.muscles.back.fitness + state.muscles.forearms.fitness) / 2;
  const pullFat =
    state.muscles.back.fatigue * 0.4 +
    state.muscles.forearms.fatigue * 0.6 +
    state.systemicFatigue * 0.25;

  // Escala progresiva Natural Climb (azul=25 .. negro=78)
  const skillIndex = clamp(
    2.1 + pullFit * 5.2 - pullFat * 1.1 + (75 - bw) * 0.015,
    0.5,
    CLIMBING_COLOR_IDS.length - 1
  );

  const count = rng.nextInt(8, 12);
  for (let i = 1; i <= count; i += 1) {
    const targetIdx = clamp(Math.round(skillIndex + rng.normal(0, 0.7)), 0, CLIMBING_COLOR_IDS.length - 1);
    const color = CLIMBING_COLOR_IDS[targetIdx]!;
    const completed = rng.bernoulli(clamp(0.92 - (targetIdx - skillIndex) * 0.35, 0.2, 0.96));
    routes.push({
      routeNumber: i,
      colors: [color],
      manualGrade: null,
      gradeScore: CLIMBING_LEVEL_BY_ID[color].score,
      attempts: completed ? rng.nextInt(1, 3) : rng.nextInt(2, 5),
      isCompleted: completed,
    });
  }

  // Impulso de escalada sobre antebrazo, espalda, bíceps y core
  const climbDose = count * 0.65;
  for (const mg of ['forearms', 'back', 'biceps', 'core'] as MuscleGroup[]) {
    state.muscles[mg].fitness += PHYSIOLOGY.banister.fitnessGainPerLogDose * Math.log(1 + climbDose / 8);
    state.muscles[mg].fatigue += PHYSIOLOGY.banister.muscleFatigueGainPerSet * climbDose * 0.7;
  }
  state.tendonIrritation.elbow += PHYSIOLOGY.biomechanics.climbingPullTendonGain * 0.7;
  state.tendonIrritation.fingers_pulleys += PHYSIOLOGY.biomechanics.climbingPullTendonGain;
  state.systemicFatigue += 0.22;

  return { routes, loadScore: round1(count * 3.8) };
}

export function computeDiscomfortMapFromTendon(
  tendonIrritation: Record<DiscomfortZoneId, number>
): DailyDiscomfortMap {
  const out: DailyDiscomfortMap = {};
  for (const z of DISCOMFORT_ZONE_IDS) {
    const v = tendonIrritation[z];
    if (v >= PHYSIOLOGY.biomechanics.tendonSevereThreshold) out[z] = 3;
    else if (v >= PHYSIOLOGY.biomechanics.tendonModerateThreshold) out[z] = 2;
    else if (v >= PHYSIOLOGY.biomechanics.tendonModerateThreshold * 0.72) out[z] = 1;
  }
  return out;
}
