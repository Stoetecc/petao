import type { MuscleGroup } from '../../src/shared/types.js';

/**
 * Constantes fisiológicas congeladas para la Planta Latente de Petao Time-Machine.
 *
 * CONTRATO ANTI-MAQUILLAJE (Anti-Rigging Law):
 * Estas constantes provienen de rangos de literatura (Banister-Calvert, Brzycki,
 * Hall 2011, Buchheit ln-rMSSD). Prohibido retocarlas para esconder fallos o
 * falsas alarmas de los algoritmos de Petao.
 */
export const PHYSIOLOGY = {
  /** Modelo impulso-respuesta Banister multi-compartimento */
  banister: {
    tauFitnessDays: 35,
    tauSystemicFatigueDays: 5.5,
    doseRefSets: 6,
    fitnessGainPerLogDose: 0.011,
    muscleFatigueGainPerSet: 0.022,
    systemicFatiguePerLoadUnit: 0.0085,
    systemicFatiguePerSleepDeficitHour: 0.11,
    systemicFatigueDecayFromStress: 0.09,
    fitnessCapacityGainScale: 0.85,
    muscleFatigueCapacityLossScale: 0.24,
    synergistFatigueCapacityLossScale: 0.072,
    systemicFatigueCapacityLossScale: 0.085,
    muscleFatigueTauDays: {
      quads: 3.0,
      hamstrings: 3.0,
      glutes: 3.0,
      back: 2.8,
      chest: 2.5,
      shoulders: 2.4,
      biceps: 1.9,
      triceps: 1.9,
      forearms: 1.8,
      calves: 1.8,
      core: 1.7,
      other: 2.2,
    } as Record<MuscleGroup, number>,
  },

  /** Biomecánica serie a serie (curva inversa de Brzycki, distinta a Epley de Petao) */
  biomechanics: {
    intraSetDropConservative: 0.025,
    intraSetDropNearFailure: 0.055,
    setNoiseCv: 0.022,
    tendonDecayDays: 4.8,
    tendonLoadPerHardSet: 0.065,
    tendonFailureMultiplier: 1.65,
    tendonModerateThreshold: 0.58,
    tendonSevereThreshold: 0.92,
    climbingPullTendonGain: 0.14,
  },

  /** Eje autonómico nocturno en espacio log-normal ln(rMSSD) */
  autonomic: {
    hrvOuRho: 0.45,
    hrvDayCv: 0.085,
    hrvSystemicSlope: 0.17,
    hrvSleepDeficitSlopePerHour: 0.045,
    hrvAlcoholEffectLog: -0.175,
    hrvIllnessEffectLog: -0.28,

    rhrOuRho: 0.4,
    rhrDaySdBpm: 1.8,
    rhrSystemicSlopeBpm: 3.8,
    rhrAlcoholEffectBpm: 4.5,
    rhrIllnessEffectBpm: 7.5,

    respRateBaselineBrpm: 14.2,
    respRateSdBrpm: 0.45,
    respRateIllnessDeltaBrpm: 2.5,

    skinTempSdC: 0.16,
    skinTempIllnessDeltaC: 0.78,

    spo2BaselinePct: 97.4,
    spo2SdPct: 0.55,
    spo2IllnessDeltaPct: -1.9,
  },

  /** Arquitectura circadiana y efecto de hábitos reales */
  sleep: {
    baselineMin: 455,
    sdMin: 28,
    weekendBedtimeShiftMin: 55,
    lateCaffeineDelayMin: 45,
    lateCaffeineLossMin: 42,
    screensLossMin: 24,
    alcoholDeepLossMin: 18,
    illnessGainMin: 35,
  },

  /** Balance tisular (Hall) + máscara hídrica de 4 compartimentos */
  body: {
    kcalPerKgFat: 7700,
    kcalPerKgLean: 1800,
    legInflammationGainKg: 0.95,
    legInflammationTauDays: 2.2,
    glycogenWaterMaxKg: 0.5,
    sodiumAr1Rho: 0.55,
    sodiumAr1SdKg: 0.34,
    lutealPeakWaterKg: 0.75,
    lutealCycleDays: 28,
    scaleQuantizationKg: 0.1,
    scaleNoiseSdKg: 0.12,
    biaFatNoiseSdPct: 0.45,
  },

  /** Sesgo sistemático del reloj PPG */
  wearable: {
    strengthIsometricBiasPct: -6,
    climbingIsometricBiasPct: -9,
    dailyNoiseCv: 0.06,
  },
} as const;
