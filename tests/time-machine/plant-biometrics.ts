import { clamp, round1 } from '../../src/shared/math.js';
import {
  formatLocalDateTimeIsoInTz,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../../src/server/utils/time.js';
import { PHYSIOLOGY } from './physiology-constants.js';
import type { SeededRng } from './rng.js';
import type {
  DailyDirective,
  LatentPhysiologyState,
  SimulatedDayObservation,
} from './types.js';
import { computeDiscomfortMapFromTendon } from './plant-biomechanics.js';

function estimateTrueBmrKcal(
  weightKg: number,
  heightCm: number,
  ageYears: number,
  sex: 'male' | 'female'
): number {
  const offset = sex === 'male' ? 5 : -161;
  return 10 * weightKg + 6.25 * heightCm - 5 * ageYears + offset;
}

function formatWakeAndSleepIso(
  dateIso: string,
  sleepDurationMin: number,
  bedtimeShiftMin: number,
  timeZone: string
): { sleepStartAt: string; sleepEndAt: string } {
  const wakeAnchorEpoch =
    parseLocalDateTimeIsoToUnixInTz(`${dateIso}T07:30:00`, timeZone) ??
    Math.floor(Date.parse(`${dateIso}T06:30:00Z`) / 1000);
  const wakeOffsetSec = Math.round(bedtimeShiftMin * 0.35 * 60);
  const wakeEpoch = wakeAnchorEpoch + wakeOffsetSec;
  const startEpoch = wakeEpoch - Math.round(sleepDurationMin * 60);
  return {
    sleepStartAt: `${formatLocalDateTimeIsoInTz(startEpoch, timeZone)}`,
    sleepEndAt: `${formatLocalDateTimeIsoInTz(wakeEpoch, timeZone)}`,
  };
}

/**
 * Avanza la biología nocturna (eje autonómico en ln-rMSSD, sueño circadiano DST-safe,
 * tejido corporal Hall y máscara hídrica de 4 compartimentos) y genera la observación
 * matinal que verá Petao a las 08:00 local.
 */
export function evolveMorningBiometrics(params: {
  state: LatentPhysiologyState;
  dateIso: string;
  weekday: number;
  directive: DailyDirective;
  prevDayTags?: ReadonlyArray<string>;
  baselineHrvMs: number;
  baselineRhrBpm: number;
  sleepGoalMinutes: number;
  heightCm: number;
  sex: 'male' | 'female';
  ageYears: number;
  watchBiasPct: number;
  watchDropoutProb: number;
  scaleWeighInProb: number;
  hasMenstrualCycle?: boolean;
  timeZone: string;
  prevWorkoutLoad: number;
  prevWorkoutKind: string | null;
  rng: SeededRng;
}): SimulatedDayObservation {
  const { state, dateIso, weekday, directive, rng } = params;
  const A = PHYSIOLOGY.autonomic;
  const S = PHYSIOLOGY.sleep;
  const B = PHYSIOLOGY.body;

  // Decaimiento diario de fatiga sistémica y actualización por estrés
  state.systemicFatigue = Math.max(
    0,
    state.systemicFatigue * Math.exp(-1 / PHYSIOLOGY.banister.tauSystemicFatigueDays) +
      directive.extraStress * PHYSIOLOGY.banister.systemicFatigueDecayFromStress
  );
  state.latestViralLoad = directive.viralLoad;

  // Sueño real con efectos causales reales de hábitos (lag t-1 -> mañana t) y DST seguro
  const isWeekend = weekday === 5 || weekday === 6;
  const nightTags = params.prevDayTags ?? [];
  const hasLateCaffeine = nightTags.includes('cafeina_tarde');
  const hasScreens = nightTags.includes('pantallas_noche');
  const hasAlcohol = nightTags.includes('alcohol');

  let sleepDurationMin =
    S.baselineMin +
    rng.normal(0, S.sdMin) +
    (hasLateCaffeine ? -S.lateCaffeineLossMin : 0) +
    (hasScreens ? -S.screensLossMin : 0) +
    (directive.viralLoad > 0.3 ? S.illnessGainMin * directive.viralLoad : 0);
  sleepDurationMin = clamp(Math.round(sleepDurationMin), 240, 600);
  state.latestTrueSleepMin = sleepDurationMin;

  const sleepDeficitHours = Math.max(0, (params.sleepGoalMinutes - sleepDurationMin) / 60);
  state.systemicFatigue += sleepDeficitHours * PHYSIOLOGY.banister.systemicFatiguePerSleepDeficitHour;

  // Proceso Ornstein-Uhlenbeck en ln(rMSSD)
  const muLogHrv = Math.log(Math.max(15, params.baselineHrvMs));
  const nextLogHrv =
    muLogHrv +
    A.hrvOuRho * (state.prevLogHrv - muLogHrv) -
    A.hrvSystemicSlope * state.systemicFatigue -
    A.hrvSleepDeficitSlopePerHour * sleepDeficitHours +
    (hasAlcohol ? A.hrvAlcoholEffectLog : 0) +
    A.hrvIllnessEffectLog * directive.viralLoad +
    rng.normal(0, A.hrvDayCv);
  state.prevLogHrv = nextLogHrv;
  const trueHrvMs = clamp(round1(Math.exp(nextLogHrv)), 12, 180);

  // FC en reposo acoplada
  const nextRhr =
    params.baselineRhrBpm +
    A.rhrOuRho * (state.prevRhrBpm - params.baselineRhrBpm) +
    A.rhrSystemicSlopeBpm * state.systemicFatigue +
    (hasAlcohol ? A.rhrAlcoholEffectBpm : 0) +
    A.rhrIllnessEffectBpm * directive.viralLoad +
    rng.normal(0, A.rhrDaySdBpm);
  state.prevRhrBpm = nextRhr;
  const trueRhrBpm = Math.round(clamp(nextRhr, 36, 110));

  // Biosensores nocturnos
  const respRate = round1(
    clamp(
      A.respRateBaselineBrpm + A.respRateIllnessDeltaBrpm * directive.viralLoad + rng.normal(0, A.respRateSdBrpm),
      9,
      28
    )
  );
  const skinTemp = round1(
    clamp(A.skinTempIllnessDeltaC * directive.viralLoad + rng.normal(0, A.skinTempSdC), -1.5, 2.5)
  );
  const spo2 = round1(
    clamp(A.spo2BaselinePct + A.spo2IllnessDeltaPct * directive.viralLoad + rng.normal(0, A.spo2SdPct), 88, 100)
  );

  // Composición corporal tisular real (Hall aproximado con P-ratio)
  const eb = directive.energyBalanceKcal;
  if (eb < 0) {
    // Déficit: mayor proporción de grasa si hay estímulo de fuerza
    const avgFitness =
      (state.muscles.chest.fitness + state.muscles.back.fitness + state.muscles.quads.fitness) / 3;
    const fatFrac = clamp(0.82 + Math.min(0.1, avgFitness * 0.4), 0.75, 0.94);
    state.fatMassKg = Math.max(4, state.fatMassKg + (eb * fatFrac) / B.kcalPerKgFat);
    state.leanMassKg = Math.max(30, state.leanMassKg + (eb * (1 - fatFrac)) / B.kcalPerKgLean);
  } else if (eb > 0) {
    const leanFrac = 0.42;
    state.leanMassKg += (eb * leanFrac) / B.kcalPerKgLean;
    state.fatMassKg += (eb * (1 - leanFrac)) / B.kcalPerKgFat;
  }

  // Máscara hídrica de 4 compartimentos
  state.inflammationWaterKg =
    state.inflammationWaterKg * Math.exp(-1 / B.legInflammationTauDays) + state.pendingLegEdemaKg;
  state.pendingLegEdemaKg = 0;

  const targetGlyc = eb < -150 ? -0.35 : eb > 150 ? 0.35 : 0;
  state.glycogenWaterKg = 0.65 * state.glycogenWaterKg + 0.35 * targetGlyc + rng.normal(0, 0.08);
  state.glycogenWaterKg = clamp(state.glycogenWaterKg, -B.glycogenWaterMaxKg, B.glycogenWaterMaxKg);

  state.sodiumWaterKg = rng.ar1Step(state.sodiumWaterKg, B.sodiumAr1Rho, B.sodiumAr1SdKg);
  if (isWeekend) {
    state.sodiumWaterKg += rng.bernoulli(0.45) ? 0.35 : 0;
  }

  const cycleWaterKg = params.hasMenstrualCycle
    ? (B.lutealPeakWaterKg * 0.5) * (1 + Math.sin((2 * Math.PI * (state.dayIndex % B.lutealCycleDays)) / B.lutealCycleDays))
    : 0;

  const trueBodyWeightKg = state.leanMassKg + state.fatMassKg;
  const scaleRawKg =
    trueBodyWeightKg +
    state.inflammationWaterKg +
    state.glycogenWaterKg +
    state.sodiumWaterKg +
    cycleWaterKg +
    rng.normal(0, B.scaleNoiseSdKg);
  const scaleWeightKg = Math.round(scaleRawKg / B.scaleQuantizationKg) * B.scaleQuantizationKg;

  // Gasto calórico real + sesgo sistemático PPG del reloj
  const bmr = estimateTrueBmrKcal(trueBodyWeightKg, params.heightCm, params.ageYears, params.sex);
  const neat = clamp(Math.round(rng.normal(420, 95)), 180, 950);
  const workoutActiveKcal = Math.max(0, Math.round(params.prevWorkoutLoad * 4.5));
  const trueTotalKcal = bmr + neat + workoutActiveKcal;
  const modalityBias =
    params.prevWorkoutKind === 'indoor_climbing'
      ? PHYSIOLOGY.wearable.climbingIsometricBiasPct / 100
      : params.prevWorkoutKind === 'strength'
        ? PHYSIOLOGY.wearable.strengthIsometricBiasPct / 100
        : 0;
  const watchTotalKcal = Math.round(
    trueTotalKcal * (1 + params.watchBiasPct + modalityBias) * (1 + rng.normal(0, PHYSIOLOGY.wearable.dailyNoiseCv))
  );
  const watchActiveKcal = Math.max(80, Math.round(watchTotalKcal - bmr));
  const steps = clamp(Math.round(rng.normal(8600, 2100) + (isWeekend ? 1400 : 0)), 2000, 22000);
  const activeMinutes = clamp(Math.round(steps / 185 + params.prevWorkoutLoad * 0.45), 10, 180);

  // Sueño por fases y marcas ISO locales en Europe/Madrid
  const deepMin = clamp(
    Math.round(sleepDurationMin * 0.19 + (hasAlcohol ? -S.alcoholDeepLossMin : 0) + rng.normal(0, 10)),
    30,
    160
  );
  const remMin = clamp(Math.round(sleepDurationMin * 0.22 + rng.normal(0, 12)), 35, 160);
  const awakeMin = clamp(Math.round(rng.normal(24, 9)), 5, 75);
  const lightMin = Math.max(40, sleepDurationMin - deepMin - remMin);
  const bedShiftMin =
    (isWeekend ? S.weekendBedtimeShiftMin : 0) +
    (hasLateCaffeine ? S.lateCaffeineDelayMin : 0) +
    rng.normal(0, 20);
  const { sleepStartAt, sleepEndAt } = formatWakeAndSleepIso(
    dateIso,
    sleepDurationMin,
    bedShiftMin,
    params.timeZone
  );

  const watchDropoutProb = directive.watchDropoutProbOverride ?? params.watchDropoutProb;
  const hasWatch = !rng.bernoulli(watchDropoutProb);
  const hasScale = !directive.skipWeighIn && rng.bernoulli(params.scaleWeighInProb);
  const logPerimeters = state.dayIndex % 14 === 0;

  const discomforts = computeDiscomfortMapFromTendon(state.tendonIrritation);
  const hasAnyTag = directive.tags.length > 0;
  const hasAnyDiscomfort = Object.keys(discomforts).length > 0;
  const energyBase = clamp(
    Math.round(4 - state.systemicFatigue * 1.1 - directive.viralLoad * 2.0 + rng.normal(0, 0.55)),
    1,
    5
  );
  const stressBase = clamp(
    Math.round(2 + directive.extraStress * 2.1 + state.systemicFatigue * 0.65 + rng.normal(0, 0.55)),
    1,
    5
  );

  const trueFatPct = (state.fatMassKg / trueBodyWeightKg) * 100;
  const biaFatPct = round1(clamp(trueFatPct + rng.normal(0, B.biaFatNoiseSdPct), 5, 45));
  const waistCm = round1(72 + state.fatMassKg * 0.72 + rng.normal(0, 0.2));
  const chestCm = round1(90 + state.leanMassKg * 0.19 + rng.normal(0, 0.2));
  const hipCm = round1(84 + state.fatMassKg * 0.45 + state.leanMassKg * 0.08 + rng.normal(0, 0.2));
  const armCm = round1(26 + state.leanMassKg * 0.16 + rng.normal(0, 0.12));
  const thighCm = round1(44 + state.leanMassKg * 0.22 + rng.normal(0, 0.15));

  // Tracking recuperación post-enfermedad
  if (directive.illnessReported) {
    state.daysSinceIllnessEnd = 0;
    state.reentrySessionsRemaining = 2;
  } else if (state.daysSinceIllnessEnd !== null) {
    state.daysSinceIllnessEnd += 1;
  }

  return {
    dateIso,
    healthLog: hasWatch
      ? {
          steps,
          distanceMeters: Math.round(steps * 0.76),
          activeCaloriesKcal: watchActiveKcal,
          totalCaloriesKcal: watchTotalKcal,
          activeMinutes,
          sleepMinutes: sleepDurationMin,
          sleepDeepMinutes: deepMin,
          sleepRemMinutes: remMin,
          sleepLightMinutes: lightMin,
          sleepAwakeMinutes: awakeMin,
          sleepStartAt,
          sleepEndAt,
          restingHrBpm: trueRhrBpm,
          hrvMs: trueHrvMs,
          spo2AvgPct: spo2,
          respiratoryRateBrpm: respRate,
          skinTempDeviationC: skinTemp,
        }
      : null,
    bodyMetric: hasScale
      ? {
          weightKg: round1(scaleWeightKg),
          bodyFatPct: state.dayIndex % 3 === 0 ? biaFatPct : null,
          muscleMassKg: state.dayIndex % 3 === 0 ? round1(state.leanMassKg) : null,
          waistCm: logPerimeters ? waistCm : null,
          chestCm: logPerimeters ? chestCm : null,
          hipCm: logPerimeters ? hipCm : null,
          armCm: logPerimeters ? armCm : null,
          thighCm: logPerimeters ? thighCm : null,
          source: 'manual',
        }
      : null,
    checkin:
      hasAnyTag || hasAnyDiscomfort || rng.bernoulli(0.75)
        ? {
            energyScore: energyBase,
            stressScore: stressBase,
            tags: [...new Set(directive.tags)],
            discomforts,
            notes: directive.illnessReported ? `Día viral simulado ${shiftDateIso(dateIso, 0)}` : null,
          }
        : null,
  };
}
