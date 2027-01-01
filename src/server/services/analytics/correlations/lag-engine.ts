import {
  BEDTIME_SENSITIVE_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
} from '../../../../shared/checkins.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  CoachCorrelationDTO,
  CoachCorrelationPointDTO,
  DailyMusicFeatures,
} from '../../../../shared/types.js';
import type { DailyCheckinRow } from '../../checkins.js';
import {
  benjaminiHochberg,
  circularBlockPermutationTest,
  effectiveCorrelationSampleSize,
} from '../stats-rigor.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  daysBetweenInclusive,
  round1,
  round2,
  spearmanRho,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../health-features.js';
import { localizeCorrelationDto } from '../correlations-i18n.js';
import { buildDayFeatureMap, type DayFeatureVector } from './day-features.js';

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
  locale?: AppLocale;
}): CoachCorrelationDTO[] {
  const locale: AppLocale = params.locale ?? 'es';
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
      const nEff = round1(effectiveCorrelationSampleSize(best.xs, best.ys));
      if (nEff < 8) continue;
      const perm = circularBlockPermutationTest({
        xs: best.xs,
        ys: best.ys,
        permutations: 500,
        seed: hashSeed(`${spec.id}:${best.dto.lagDays}`),
      });
      if (perm.pValue === null) continue;
      // Corrección por multiplicidad de lags candidatos (evita lag shopping)
      const lagAdjustedP = Math.min(1, Number((perm.pValue * Math.max(1, spec.lags.length)).toFixed(4)));
      candidates.push({
        dto: {
          ...best.dto,
          pValue: lagAdjustedP,
          nEff,
        },
        pValue: lagAdjustedP,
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

  return filtered
    .sort((a, b) => Math.abs(b.rho) - Math.abs(a.rho) || b.n - a.n)
    .map((dto) => localizeCorrelationDto(dto, locale));
}

