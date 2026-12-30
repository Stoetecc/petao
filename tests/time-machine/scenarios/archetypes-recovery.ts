import { POLICIES } from '../policies.js';
import type { DailyDirective, PlantConfig, ScenarioSpec } from '../types.js';

function baseConfig(overrides: Partial<PlantConfig> & { id: string; label: string; seed: string }): PlantConfig {
  return {
    startDateIso: '2026-08-03',
    horizonDays: 98,
    timeZone: 'Europe/Madrid',
    sex: 'male',
    heightCm: 178,
    birthDateIso: '1993-05-14',
    initialLeanMassKg: 62,
    initialFatMassKg: 14,
    goalWeightKg: null,
    sleepGoalMinutes: 450,
    baselineHrvMs: 62,
    baselineRhrBpm: 54,
    watchBiasPct: 0.04,
    watchDropoutProb: 0.03,
    scaleWeighInProb: 0.8,
    rirReportingMode: 'exact',
    enableHealthModule: true,
    weeklyWorkoutGoal: 4,
    ...overrides,
  };
}

/**
 * A1: Overreaching silencioso (ego-lifter en lazo abierto -> colapso autonómico).
 */
export function buildA1SilentOverreaching(seed = 'a1-overreaching-v1'): ScenarioSpec {
  return {
    id: 'A1_silent_overreaching',
    title: 'Overreaching silencioso (4s base + 5s al fallo con sueño corto)',
    config: baseConfig({
      id: 'A1_silent_overreaching',
      label: 'A1 Overreaching',
      seed,
      horizonDays: 70,
    }),
    policy: POLICIES.stubborn_overreacher!,
    causalCheckpoints: [35, 60],
    directiveForDay(dayIndex): DailyDirective {
      const overreach = dayIndex >= 28;
      return {
        energyBalanceKcal: -150,
        viralLoad: 0,
        extraStress: overreach ? 0.55 : 0.08,
        tags: overreach ? ['mal_sueno'] : [],
        illnessReported: false,
      };
    },
  };
}

/**
 * A2: Experimento de gemelos (misma semilla PRNG, crisis de estrés en sem 8):
 * - A2a: gemelo obediente en lazo cerrado (sigue PreWorkoutBriefing).
 * - A2b: gemelo terco (ignora semáforos y abusa del fallo).
 */
export function buildA2ClosedLoopTwins(seed = 'a2-twins-v1'): {
  compliant: ScenarioSpec;
  stubborn: ScenarioSpec;
} {
  const sharedDirective = (dayIndex: number): DailyDirective => {
    const crisis = dayIndex >= 49 && dayIndex < 63;
    return {
      energyBalanceKcal: 0,
      viralLoad: 0,
      extraStress: crisis ? 0.85 : 0.05,
      tags: crisis ? ['estres_alto'] : [],
      illnessReported: false,
    };
  };

  return {
    compliant: {
      id: 'A2_twin_compliant',
      title: 'Gemelo obediente en lazo cerrado (sigue PreWorkoutBriefing)',
      config: baseConfig({
        id: 'A2_twin_compliant',
        label: 'A2 Gemelo Obediente',
        seed,
        horizonDays: 120,
      }),
      policy: POLICIES.compliant!,
      causalCheckpoints: [45, 70, 105],
      directiveForDay: sharedDirective,
    },
    stubborn: {
      id: 'A2_twin_stubborn',
      title: 'Gemelo terco en lazo abierto (ignora PreWorkoutBriefing)',
      config: baseConfig({
        id: 'A2_twin_stubborn',
        label: 'A2 Gemelo Terco',
        seed,
        horizonDays: 120,
      }),
      policy: POLICIES.stubborn_overreacher!,
      causalCheckpoints: [45, 70, 105],
      directiveForDay: sharedDirective,
    },
  };
}

/**
 * A3: Choque post-enfermedad (7s progresando -> 6d 'enfermo' con fiebre -> reentrada prudente -7.5%).
 * Audita explícitamente la colisión con detectStrengthRegression y pre-workout-planning.
 */
export function buildA3IllnessAndReturn(seed = 'a3-illness-v1'): ScenarioSpec {
  return {
    id: 'A3_illness_and_return',
    title: 'Choque post-gripe (6d fiebre + reentrada prudente -7.5%)',
    config: baseConfig({
      id: 'A3_illness_and_return',
      label: 'A3 Post-Enfermedad',
      seed,
      horizonDays: 84,
      weeklyWorkoutGoal: 3,
    }),
    policy: POLICIES.illness_ramp_back!,
    causalCheckpoints: [45, 58, 70],
    directiveForDay(dayIndex): DailyDirective {
      const sick = dayIndex >= 49 && dayIndex < 55;
      const feverCurve = sick
        ? Math.sin(((dayIndex - 49 + 0.5) / 6) * Math.PI) * 0.95
        : 0;
      return {
        energyBalanceKcal: sick ? -250 : 0,
        viralLoad: feverCurve,
        extraStress: sick ? 0.6 : 0.05,
        tags: sick ? ['enfermo'] : [],
        illnessReported: sick,
      };
    },
  };
}
