import { computeWeightEmaSeries, detectWeightPlateau } from '../../src/shared/body-metrics.js';
import {
  buildDayFeatureMap,
  computeMuscleVolumeCurves,
} from '../../src/server/services/analytics/index.js';
import {
  discoverHypothesisCandidates,
  runScientificCycle,
} from '../../src/server/services/health-coach/scientist.js';
import { parseLocalDateTimeIsoToUnixInTz, shiftDateIso } from '../../src/server/utils/time.js';
import { createTimeMachineDb, insertMorningObservations } from './db-harness.js';
import { evolveMorningBiometrics } from './plant-biometrics.js';
import { createInitialLatentState, decayBiomechanicsOneDay } from './plant-biomechanics.js';
import { SeededRng } from './rng.js';
import type { MonteCarloSuiteResult, PlantConfig, WilsonInterval } from './types.js';

/** Intervalo de confianza Wilson al 95 % (sin aproximaciones rotas cerca de 0 o 1). */
export function computeWilson95(hits: number, trials: number): WilsonInterval {
  if (trials <= 0) {
    return { hits: 0, trials: 0, rate: 0, ciLow: 0, ciHigh: 0 };
  }
  const z = 1.959963984540054;
  const p = hits / trials;
  const z2 = z * z;
  const denom = 1 + z2 / trials;
  const center = (p + z2 / (2 * trials)) / denom;
  const margin = (z * Math.sqrt((p * (1 - p) + z2 / (4 * trials)) / trials)) / denom;
  return {
    hits,
    trials,
    rate: Math.round(p * 1000) / 1000,
    ciLow: Math.round(Math.max(0, center - margin) * 1000) / 1000,
    ciHigh: Math.round(Math.min(1, center + margin) * 1000) / 1000,
  };
}

function makeNullConfig(id: string, seed: string, horizonDays: number): PlantConfig {
  return {
    id,
    label: id,
    startDateIso: '2026-07-01',
    horizonDays,
    seed,
    timeZone: 'Europe/Madrid',
    sex: 'male',
    heightCm: 178,
    birthDateIso: '1993-05-14',
    initialLeanMassKg: 62,
    initialFatMassKg: 15,
    goalWeightKg: 68,
    sleepGoalMinutes: 450,
    baselineHrvMs: 62,
    baselineRhrBpm: 54,
    watchBiasPct: 0.05,
    watchDropoutProb: 0.04,
    scaleWeighInProb: 0.75,
    rirReportingMode: 'exact',
    enableHealthModule: true,
  };
}

/**
 * MC1: Scientist bajo hipótesis nula (ruido puro + 6 tags diarios aleatorios independientes).
 * Mide cuántas veces `discoverHypothesisCandidates` (FDR BH q=0.15) inventa una hipótesis falsa.
 */
export function runMc1ScientistNullFdr(trials = 30, baseSeed = 'mc1-null'): MonteCarloSuiteResult {
  const startedMs = Date.now();
  let athletesWithFalseTagConfirmed = 0;
  let totalFalseTagConfirmed = 0;
  let totalFalseTagDiscovered = 0;
  const totalEvaluatedAthletes = trials;

  const nullTags = ['creatina', 'magnesio', 'lectura', 'ducha_fria', 'estiramientos', 'siesta'];

  for (let i = 0; i < trials; i += 1) {
    const rng = new SeededRng(`${baseSeed}-${i}`);
    const cfg = makeNullConfig(`mc1-${i}`, `${baseSeed}-${i}`, 120);
    const dbCtx = createTimeMachineDb(cfg, ':memory:');
    try {
      const state = createInitialLatentState({
        startDateIso: cfg.startDateIso,
        baselineHrvMs: cfg.baselineHrvMs,
        baselineRhrBpm: cfg.baselineRhrBpm,
        initialLeanMassKg: cfg.initialLeanMassKg,
        initialFatMassKg: cfg.initialFatMassKg,
        exercises: [...dbCtx.exerciseBySlug.values()],
      });

      const dailyLogs = [];
      const dailyCheckins = [];
      let prevDayTags: string[] = [];
      for (let d = 0; d < cfg.horizonDays; d += 1) {
        const dateIso = shiftDateIso(cfg.startDateIso, d);
        const morningEpoch =
          parseLocalDateTimeIsoToUnixInTz(`${dateIso}T08:00:00`, cfg.timeZone) ?? 1_767_225_600 + d * 86_400;
        const weekday = (new Date(`${dateIso}T12:00:00Z`).getUTCDay() + 6) % 7;
        const tags = nullTags.filter(() => rng.bernoulli(0.35));
        state.dayIndex = d;
        state.dateIso = dateIso;
        if (d > 0) decayBiomechanicsOneDay(state);

        const obs = evolveMorningBiometrics({
          state,
          dateIso,
          weekday,
          directive: {
            energyBalanceKcal: 0,
            viralLoad: 0,
            extraStress: 0,
            tags,
            illnessReported: false,
          },
          prevDayTags,
          baselineHrvMs: cfg.baselineHrvMs,
          baselineRhrBpm: cfg.baselineRhrBpm,
          sleepGoalMinutes: cfg.sleepGoalMinutes,
          heightCm: cfg.heightCm,
          sex: cfg.sex,
          ageYears: 33,
          watchBiasPct: cfg.watchBiasPct,
          watchDropoutProb: cfg.watchDropoutProb,
          scaleWeighInProb: cfg.scaleWeighInProb,
          timeZone: cfg.timeZone,
          prevWorkoutLoad: 0,
          prevWorkoutKind: null,
          rng,
        });
        prevDayTags = tags;
        insertMorningObservations(dbCtx, obs, morningEpoch);
        if (obs.healthLog) {
          dailyLogs.push({ dateIso, sleepSessions: 1, ...obs.healthLog });
        }
        if (obs.checkin) {
          dailyCheckins.push({ dateIso, ...obs.checkin });
        }
      }

      const endIso = shiftDateIso(cfg.startDateIso, cfg.horizonDays - 1);
      const dayMap = buildDayFeatureMap({
        dailyLogs,
        workouts: [],
        dailyCheckins,
        startIso: cfg.startDateIso,
        endIso,
        timeZone: cfg.timeZone,
        sleepGoalMinutes: cfg.sleepGoalMinutes,
      });

      const goals = { stepsWeekly: 70000, sleepMinutes: 450, weightKg: null };
      discoverHypothesisCandidates({
        sqlite: dbCtx.sqlite,
        dayMap,
        goals,
        rangeEnd: endIso,
        maxNew: 12,
        nowEpochSec: 1_780_000_000,
      });
      runScientificCycle({
        sqlite: dbCtx.sqlite,
        dayMap,
        goals,
        rangeEnd: endIso,
        nowEpochSec: 1_780_000_000,
      });

      const discTags = (
        dbCtx.sqlite
          .prepare(
            `SELECT COUNT(*) AS c FROM coach_hypotheses WHERE rule_json LIKE '%"tag:%'`
          )
          .get() as { c: number }
      ).c;
      const confTags = (
        dbCtx.sqlite
          .prepare(
            `SELECT COUNT(*) AS c FROM coach_hypotheses WHERE status = 'confirmed' AND rule_json LIKE '%"tag:%'`
          )
          .get() as { c: number }
      ).c;

      totalFalseTagDiscovered += discTags;
      if (confTags > 0) {
        athletesWithFalseTagConfirmed += 1;
        totalFalseTagConfirmed += confTags;
      }
    } finally {
      dbCtx.close();
    }
  }

  return {
    id: 'MC1_scientist_null_fdr',
    title: 'Scientist nulo (FDR BH q=0.15 + 70/30 sobre 6 tags independientes)',
    trials,
    elapsedMs: Date.now() - startedMs,
    primaryMetric: computeWilson95(athletesWithFalseTagConfirmed, totalEvaluatedAthletes),
    notes: `${totalFalseTagConfirmed} tags falsos confirmados (${totalFalseTagDiscovered} descubiertos) en ${trials} atletas nulos`,
  };
}

/**
 * MC2: Falsa alarma de meseta cuando el atleta pierde grasa de verdad (-420 kcal/d)
 * con máscara hídrica realista (+edema post-pierna, AR(1) sodio, pesajes 5x/sem).
 */
export function runMc2PlateauWaterMaskingFpr(
  trials = 25,
  baseSeed = 'mc2-plateau'
): MonteCarloSuiteResult {
  const startedMs = Date.now();
  let falsePlateauTrials = 0;
  let falsePlateauDays = 0;
  let totalCheckedDays = 0;

  for (let i = 0; i < trials; i += 1) {
    const rng = new SeededRng(`${baseSeed}-${i}`);
    const cfg = makeNullConfig(`mc2-${i}`, `${baseSeed}-${i}`, 90);
    const state = createInitialLatentState({
      startDateIso: cfg.startDateIso,
      baselineHrvMs: cfg.baselineHrvMs,
      baselineRhrBpm: cfg.baselineRhrBpm,
      initialLeanMassKg: cfg.initialLeanMassKg,
      initialFatMassKg: cfg.initialFatMassKg,
      exercises: [],
    });

    const weighIns: Array<{ dateIso: string; weightKg: number }> = [];
    let trialHadFalsePlateau = false;

    for (let d = 0; d < cfg.horizonDays; d += 1) {
      const dateIso = shiftDateIso(cfg.startDateIso, d);
      const weekday = (new Date(`${dateIso}T12:00:00Z`).getUTCDay() + 6) % 7;
      state.dayIndex = d;
      state.dateIso = dateIso;
      if (weekday === 1 || weekday === 4) {
        state.pendingLegEdemaKg = 0.95;
      }

      const obs = evolveMorningBiometrics({
        state,
        dateIso,
        weekday,
        directive: {
          energyBalanceKcal: -420,
          viralLoad: 0,
          extraStress: 0,
          tags: [],
          illnessReported: false,
        },
        baselineHrvMs: cfg.baselineHrvMs,
        baselineRhrBpm: cfg.baselineRhrBpm,
        sleepGoalMinutes: cfg.sleepGoalMinutes,
        heightCm: cfg.heightCm,
        sex: cfg.sex,
        ageYears: 33,
        watchBiasPct: 0.05,
        watchDropoutProb: 1,
        scaleWeighInProb: 0.72,
        timeZone: cfg.timeZone,
        prevWorkoutLoad: 0,
        prevWorkoutKind: null,
        rng,
      });
      if (obs.bodyMetric) {
        weighIns.push({ dateIso, weightKg: obs.bodyMetric.weightKg });
      }

      if (d >= 21) {
        const ema = computeWeightEmaSeries(weighIns, 0.2);
        const plateau = detectWeightPlateau({
          series: ema,
          todayIso: dateIso,
          goalWeightKg: 65,
        });
        totalCheckedDays += 1;
        if (plateau) {
          falsePlateauDays += 1;
          trialHadFalsePlateau = true;
        }
      }
    }
    if (trialHadFalsePlateau) falsePlateauTrials += 1;
  }

  return {
    id: 'MC2_plateau_water_masking_fpr',
    title: 'Detector de meseta bajo déficit real (-420 kcal/d) + agua',
    trials,
    elapsedMs: Date.now() - startedMs,
    primaryMetric: computeWilson95(falsePlateauTrials, trials),
    secondaryMetric: computeWilson95(falsePlateauDays, totalCheckedDays),
    notes: `FPR por día evaluado (d21..d89): ${falsePlateauDays}/${totalCheckedDays}`,
  };
}

/**
 * MC3: Curvas de volumen muscular con pendiente constante independiente del volumen (8..18 series/sem).
 */
export function runMc3VolumeCurveFlatFpr(
  trials = 20,
  baseSeed = 'mc3-volume'
): MonteCarloSuiteResult {
  const startedMs = Date.now();
  let hallucinatedSweetSpots = 0;

  for (let i = 0; i < trials; i += 1) {
    const rng = new SeededRng(`${baseSeed}-${i}`);
    const startIso = '2026-06-01';
    const workouts = [];
    const totalWeeks = 24;

    for (let w = 0; w < totalWeeks; w += 1) {
      const setsThisWeek = rng.nextInt(8, 18);
      const dateIso = shiftDateIso(startIso, w * 7 + 1);
      // Fuerza real sube a ritmo constante +0.25%/sem totalmente independiente del volumen
      const baseWeight = 80 * (1 + w * 0.0025) * (1 + rng.normal(0, 0.018));
      const sets = Array.from({ length: setsThisWeek }, (_, idx) => ({
        exerciseId: 1,
        exerciseName: 'Press banca',
        muscleGroup: 'chest' as const,
        secondaryMuscles: [],
        loadMode: 'weight' as const,
        loadUnit: 'kg',
        loadLabel: null,
        equipment: 'barbell' as const,
        setNumber: idx + 1,
        setType: 'normal' as const,
        weightKg: Math.round(baseWeight / 1.25) * 1.25,
        reps: 8,
        rir: 2,
        isCompleted: true,
        isPr: false,
      }));
      workouts.push({
        id: w + 1,
        dateIso,
        startedAt: 1_767_225_600 + w * 7 * 86_400,
        name: 'Fuerza',
        routineName: null,
        linkedSource: null,
        caloriesKcal: null,
        avgHrBpm: null,
        activeZoneMinutes: null,
        durationMinutes: 55,
        preWorkout: false,
        source: 'manual',
        exerciseType: 'strength',
        activityKind: 'strength' as const,
        sets,
      });
    }

    const endIso = shiftDateIso(startIso, totalWeeks * 7 - 1);
    const curves = computeMuscleVolumeCurves({
      workouts,
      rangeEnd: endIso,
      weeksWindow: 20,
      maxDataDateIso: endIso,
    });
    const chest = curves.find((c) => c.muscleGroup === 'chest');
    if (chest && chest.sweetSpotMinSets !== null) {
      hallucinatedSweetSpots += 1;
    }
  }

  return {
    id: 'MC3_volume_curve_flat_fpr',
    title: 'Curvas de volumen bajo fuerza plana independiente del volumen',
    trials,
    elapsedMs: Date.now() - startedMs,
    primaryMetric: computeWilson95(hallucinatedSweetSpots, trials),
    notes: `${hallucinatedSweetSpots}/${trials} atletas nulos mostraron sweetSpot alucinado`,
  };
}
