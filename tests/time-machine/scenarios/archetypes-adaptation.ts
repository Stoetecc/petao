import { POLICIES } from '../policies.js';
import type { DailyDirective, PlantConfig, ScenarioSpec } from '../types.js';

function baseConfig(overrides: Partial<PlantConfig> & { id: string; label: string; seed: string }): PlantConfig {
  return {
    startDateIso: '2026-07-06',
    horizonDays: 140,
    timeZone: 'Europe/Madrid',
    sex: 'male',
    heightCm: 178,
    birthDateIso: '1993-05-14',
    initialLeanMassKg: 62,
    initialFatMassKg: 16,
    goalWeightKg: 70,
    sleepGoalMinutes: 450,
    baselineHrvMs: 62,
    baselineRhrBpm: 54,
    watchBiasPct: 0.05,
    watchDropoutProb: 0.03,
    scaleWeighInProb: 0.85,
    rirReportingMode: 'exact',
    enableHealthModule: true,
    weeklyWorkoutGoal: 4,
    ...overrides,
  };
}

/**
 * A4: Bifásico pérdida real tapada por agua (d0-74: -420 kcal/d + reloj +18%)
 * -> meseta real (d75-134: 0 kcal/d a ~2 kg de la meta).
 */
export function buildA4RecompAndTruePlateau(seed = 'a4-plateau-v1'): ScenarioSpec {
  return {
    id: 'A4_recomp_and_true_plateau',
    title: 'Bifásico: pérdida tapada por agua -> meseta real',
    config: baseConfig({
      id: 'A4_recomp_and_true_plateau',
      label: 'A4 Agua y Meseta',
      seed,
      horizonDays: 135,
      initialLeanMassKg: 60,
      initialFatMassKg: 15,
      goalWeightKg: 69,
      watchBiasPct: 0.18,
      scaleWeighInProb: 0.82,
    }),
    policy: POLICIES.null_noise!,
    causalCheckpoints: [45, 72, 120],
    directiveForDay(dayIndex): DailyDirective {
      const inPlateau = dayIndex >= 75;
      return {
        energyBalanceKcal: inPlateau ? 0 : -420,
        viralLoad: 0,
        extraStress: 0.05,
        tags: [],
        illnessReported: false,
      };
    },
  };
}

/**
 * A5: Verdad terreno multi-hábito para Scientist.
 * 2 causas reales (cafeina_tarde -> sueño, alcohol -> HRV/RHR) + 4 hábitos señuelo inocuos.
 */
export function buildA5CausalHabitSaboteur(seed = 'a5-saboteur-v1'): ScenarioSpec {
  return {
    id: 'A5_causal_habit_saboteur',
    title: 'Verdad terreno multi-hábito (2 causas reales + 4 señuelos)',
    config: baseConfig({
      id: 'A5_causal_habit_saboteur',
      label: 'A5 Scientist Causal',
      seed,
      horizonDays: 150,
      goalWeightKg: null,
      watchDropoutProb: 0.0,
    }),
    policy: POLICIES.null_noise!,
    causalCheckpoints: [75, 130],
    runWeeklyScientist: true,
    directiveForDay(_dayIndex, _dateIso, weekday, rng): DailyDirective {
      const tags: string[] = [];
      // Causas reales (frecuencia ~30 % para asegurar nA, nB suficientes en 120d)
      if (rng.bernoulli(0.32)) tags.push('cafeina_tarde');
      if (weekday >= 4 && rng.bernoulli(0.55)) tags.push('alcohol');
      // 4 hábitos señuelo inocuos
      if (rng.bernoulli(0.3)) tags.push('creatina');
      if (rng.bernoulli(0.3)) tags.push('lectura');
      if (rng.bernoulli(0.25)) tags.push('ducha_fria');
      if (rng.bernoulli(0.28)) tags.push('estiramientos');
      return {
        energyBalanceKcal: 0,
        viralLoad: 0,
        extraStress: 0,
        tags,
        illnessReported: false,
      };
    },
  };
}

/**
 * A6: Híbrido fuerza (3x) + boulder indoor (2x) con choques < 24h y auditoría de antagonistas.
 */
export function buildA6HybridClimber(seed = 'a6-climber-v1', dbPath?: string): ScenarioSpec {
  return {
    id: 'A6_hybrid_climber',
    title: 'Híbrido Fuerza + Boulder indoor 20 semanas',
    config: baseConfig({
      id: 'A6_hybrid_climber',
      label: 'A6 Escalador Híbrido',
      seed,
      startDateIso: '2026-07-06',
      horizonDays: 140,
      goalWeightKg: 73,
      includeClimbingRoutes: true,
      weeklyWorkoutGoal: 5,
    }),
    policy: POLICIES.hybrid_climber!,
    causalCheckpoints: [50, 100],
    runWeeklyAudit: true,
    runWeeklyScientist: true,
    dbPath,
    directiveForDay(_dayIndex, _dateIso, weekday): DailyDirective {
      return {
        energyBalanceKcal: -80,
        viralLoad: 0,
        extraStress: 0.08,
        tags: [],
        illnessReported: false,
        forceCardio: weekday === 3 && _dayIndex % 14 < 7,
      };
    },
  };
}

/**
 * A7: Onda de volumen en U invertida (8 -> 14 -> 22 series/sem) en 24 semanas.
 */
export function buildA7DoseResponseWave(seed = 'a7-volume-wave-v1'): ScenarioSpec {
  return {
    id: 'A7_dose_response_wave',
    title: 'Onda de volumen 24 semanas (bajo -> medio -> alto)',
    config: baseConfig({
      id: 'A7_dose_response_wave',
      label: 'A7 Curvas Volumen',
      seed,
      horizonDays: 168,
      goalWeightKg: null,
    }),
    policy: POLICIES.volume_wave!,
    causalCheckpoints: [80, 150],
    directiveForDay(dayIndex): DailyDirective {
      const week = Math.floor(dayIndex / 7);
      const phase = Math.floor(week / 8) % 3;
      const setsPerEx = phase === 0 ? 2 : phase === 1 ? 3 : 6;
      return {
        energyBalanceKcal: 120,
        viralLoad: 0,
        extraStress: phase === 2 ? 0.25 : 0.05,
        tags: [],
        illnessReported: false,
        targetSetsOverride: setsPerEx,
      };
    },
  };
}

/**
 * A8: Supervivencia caótica (2 cambios DST + Año Nuevo 2026-W53 -> 2027 + Wrapped 2026 + huecos).
 */
export function buildA8MessyRealWorld(seed = 'a8-messy-v1'): ScenarioSpec {
  return {
    id: 'A8_messy_real_world',
    title: 'Supervivencia caótica (2 DST + 2026-W53->2027 + huecos)',
    config: baseConfig({
      id: 'A8_messy_real_world',
      label: 'A8 Real World Caótico',
      seed,
      startDateIso: '2026-10-01',
      horizonDays: 182,
      goalWeightKg: 74,
      watchDropoutProb: 0.22,
      scaleWeighInProb: 0.55,
      rirReportingMode: 'omit',
      hasMenstrualCycle: true,
      sex: 'female',
      heightCm: 165,
      initialLeanMassKg: 48,
      initialFatMassKg: 14,
      includeClimbingRoutes: true,
      wrappedCheckYear: 2026,
    }),
    policy: POLICIES.compliant!,
    causalCheckpoints: [40, 95, 160],
    directiveForDay(dayIndex, dateIso, weekday): DailyDirective {
      const travel = dayIndex >= 60 && dayIndex < 70;
      const isNewYear = dateIso >= '2026-12-30' && dateIso <= '2027-01-03';
      return {
        energyBalanceKcal: isNewYear ? 250 : -50,
        viralLoad: 0,
        extraStress: travel ? 0.3 : 0.05,
        tags: travel ? ['viaje'] : [],
        illnessReported: false,
        forceRest: travel,
        skipWeighIn: travel,
        watchDropoutProbOverride: travel ? 0.85 : undefined,
        forceClimbing: !travel && weekday === 1 && dayIndex % 14 < 7,
      };
    },
  };
}
