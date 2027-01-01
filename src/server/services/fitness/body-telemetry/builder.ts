import {
  computeAgeYears,
  computeBmi,
  computeBmrKcal,
  computeEstimatedMaxHrBpm,
  computeLeanMassAndFfmi,
  computeRfmBodyFatPct,
  computeRobustWeeklyWeightRateKg,
  computeVTaperRatio,
  computeWaistToHipRatio,
  computeWeightEmaSeries,
  computeWhtr,
  detectWeightPlateau,
  isValidIsoCalendarDate,
} from '../../../../shared/body-metrics.js';
import {
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
} from '../../../../shared/defaults.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  BodyPerimeterReminderDTO,
  BodyTelemetryDTO,
  BodyTelemetrySeriesPointDTO,
  BodyTelemetryWindow,
  BodyTissuePartitionWindowDTO,
} from '../../../../shared/types.js';
import { daysDistanceIso, getTodayIsoMadrid, shiftDateIso } from '../../../utils/time.js';
import { daysBetweenInclusive, round1, round2, stdDev } from '../../analytics/health-features.js';
import {
  computePerimeterReminderState,
  getLastPerimeterMeasuredDateIso,
} from '../../perimeter-reminder.js';
import { type FitnessDbContext } from '../shared.js';
import {
  computeEnergyFlux28d,
  computeRelativePerformance90d,
} from './energy-and-performance.js';
import {
  buildPerimeterStat,
  computeTissuePartitionForWindow,
  findClosestValue,
  mergeDailyBodyRows,
  type BodyTelemetrySettingsSnapshot,
  type RawBodyRow,
} from './morphology-and-partition.js';

export function buildBodyTelemetry(
  ctx: FitnessDbContext,
  settingsSnapshot: BodyTelemetrySettingsSnapshot,
  options?: { todayIso?: string; locale?: AppLocale }
): BodyTelemetryDTO {
  const locale: AppLocale = options?.locale ?? 'es';
  const en = locale === 'en';
  const todayIso = options?.todayIso ?? getTodayIsoMadrid(new Date(), ctx.timeZone);
  const birthDate = settingsSnapshot.birthDate;
  const sex = settingsSnapshot.sex;
  const heightCm = settingsSnapshot.heightCm;
  const goalWeightKg = settingsSnapshot.goalWeightKg;

  const ageYears =
    birthDate && isValidIsoCalendarDate(birthDate)
      ? computeAgeYears(birthDate, todayIso)
      : null;
  const estimatedMaxHrBpm = ageYears !== null ? computeEstimatedMaxHrBpm(ageYears) : null;

  const rawRows = ctx.sqlite
    .prepare(
      `SELECT id, date_iso, measured_at, source, weight_kg, body_fat_pct, muscle_mass_kg,
              waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm
       FROM body_metrics
       WHERE date_iso <= ?
       ORDER BY date_iso ASC, measured_at ASC, id ASC`
    )
    .all(todayIso) as RawBodyRow[];

  const dailyRows = mergeDailyBodyRows(rawRows);
  const weightPoints = dailyRows
    .filter((r) => r.weight_kg != null && r.weight_kg > 0)
    .map((r) => ({ dateIso: r.date_iso, weightKg: r.weight_kg! }));
  const emaSeries = computeWeightEmaSeries(weightPoints, 0.2);
  const emaByDate = new Map(emaSeries.map((e) => [e.dateIso, e]));

  let lastKnownWeightForComp: number | null = null;
  let lastWeightDateIso: string | null = null;
  const emaExactByDate = new Map<string, number>();
  const series: BodyTelemetrySeriesPointDTO[] = dailyRows.map((r) => {
    const emaPt = emaByDate.get(r.date_iso);
    if (emaPt) emaExactByDate.set(r.date_iso, emaPt.emaExactKg);
    const recentKnownWeight =
      lastKnownWeightForComp !== null &&
      lastWeightDateIso !== null &&
      daysBetweenInclusive(lastWeightDateIso, r.date_iso) <= 30
        ? lastKnownWeightForComp
        : null;
    const effectiveWeight = emaPt?.emaWeightKg ?? r.weight_kg ?? recentKnownWeight;
    if (r.weight_kg != null) {
      lastKnownWeightForComp = emaPt?.emaWeightKg ?? r.weight_kg;
      lastWeightDateIso = r.date_iso;
    }

    const bodyFatPct = r.body_fat_pct != null ? round1(r.body_fat_pct) : null;
    const rfmBodyFatPct =
      r.waist_cm != null && heightCm != null && sex != null
        ? computeRfmBodyFatPct({ heightCm, waistCm: r.waist_cm, sex })
        : null;

    let leanMassKg: number | null = null;
    let fatMassKg: number | null = null;
    let ffmi: number | null = null;

    if (effectiveWeight != null && bodyFatPct != null) {
      fatMassKg = round1(effectiveWeight * (bodyFatPct / 100));
      leanMassKg = round1(effectiveWeight - fatMassKg);
      if (heightCm != null) {
        const res = computeLeanMassAndFfmi(effectiveWeight, bodyFatPct, heightCm);
        if (res) {
          leanMassKg = res.leanMassKg;
          ffmi = res.ffmi;
        }
      }
    }

    return {
      dateIso: r.date_iso,
      rawWeightKg: r.weight_kg != null ? round1(r.weight_kg) : null,
      emaWeightKg: emaPt?.emaWeightKg ?? null,
      hydrationNoiseKg: emaPt?.hydrationNoiseKg ?? null,
      bodyFatPct,
      rfmBodyFatPct,
      leanMassKg,
      fatMassKg,
      muscleMassKg: r.muscle_mass_kg != null ? round1(r.muscle_mass_kg) : null,
      ffmi,
      waistCm: r.waist_cm != null ? round1(r.waist_cm) : null,
      chestCm: r.chest_cm != null ? round1(r.chest_cm) : null,
      hipCm: r.hip_cm != null ? round1(r.hip_cm) : null,
      armCm: r.arm_cm != null ? round1(r.arm_cm) : null,
      thighCm: r.thigh_cm != null ? round1(r.thigh_cm) : null,
    };
  });

  // Weight kinetics
  const latestWeightPt = [...series].reverse().find((p) => p.rawWeightKg !== null) ?? null;
  const latestRawWeightKg = latestWeightPt?.rawWeightKg ?? null;
  const latestDateIso = latestWeightPt?.dateIso ?? null;
  const latestEmaWeightKg = latestWeightPt?.emaWeightKg ?? null;
  const hydrationNoiseKg = latestWeightPt?.hydrationNoiseKg ?? null;

  const noise30dVals = series
    .filter((p) => p.hydrationNoiseKg !== null && p.dateIso >= shiftDateIso(todayIso, -29))
    .map((p) => p.hydrationNoiseKg!);
  const hydrationStd30dKg =
    stdDev(noise30dVals) !== null ? round2(stdDev(noise30dVals)!) : null;

  const weeklyRateKg = computeRobustWeeklyWeightRateKg(emaSeries, {
    anchorDateIso: latestDateIso ?? undefined,
    windowDays: 28,
    minSpanDays: 12,
    minPoints: 3,
  });

  const weeklyRatePctBw =
    weeklyRateKg !== null && latestEmaWeightKg != null && latestEmaWeightKg > 0
      ? round2((weeklyRateKg / latestEmaWeightKg) * 100)
      : null;

  const ref30Ema = latestDateIso
    ? findClosestValue(
        series,
        shiftDateIso(latestDateIso, -30),
        shiftDateIso(latestDateIso, -45),
        shiftDateIso(latestDateIso, -18),
        (p) => p.emaWeightKg
      )
    : null;
  const ref90Ema = latestDateIso
    ? findClosestValue(
        series,
        shiftDateIso(latestDateIso, -90),
        shiftDateIso(latestDateIso, -115),
        shiftDateIso(latestDateIso, -65),
        (p) => p.emaWeightKg
      )
    : null;

  const delta30dEmaKg =
    latestEmaWeightKg !== null && ref30Ema !== null ? round1(latestEmaWeightKg - ref30Ema) : null;
  const delta90dEmaKg =
    latestEmaWeightKg !== null && ref90Ema !== null ? round1(latestEmaWeightKg - ref90Ema) : null;

  const goalDeltaKg =
    goalWeightKg !== null && latestEmaWeightKg !== null
      ? round1(goalWeightKg - latestEmaWeightKg)
      : null;

  let etaWeeks: number | null = null;
  let etaDateIso: string | null = null;
  if (
    goalDeltaKg !== null &&
    weeklyRateKg !== null &&
    Math.abs(goalDeltaKg) >= 0.2 &&
    Math.abs(weeklyRateKg) >= 0.05 &&
    Math.sign(goalDeltaKg) === Math.sign(weeklyRateKg)
  ) {
    const rawWeeks = goalDeltaKg / weeklyRateKg;
    if (rawWeeks > 0 && rawWeeks <= 104) {
      etaWeeks = round1(rawWeeks);
      etaDateIso = shiftDateIso(todayIso, Math.round(rawWeeks * 7));
    }
  }

  // Composition snapshot
  const latestFatPt = [...series].reverse().find((p) => p.bodyFatPct !== null) ?? null;
  const latestMusclePt = [...series].reverse().find((p) => p.muscleMassKg !== null) ?? null;
  const latestBodyFatPct = latestFatPt?.bodyFatPct ?? null;
  const latestMuscleMassKg = latestMusclePt?.muscleMassKg ?? null;

  const refWeight = latestEmaWeightKg ?? latestRawWeightKg;
  const bmi =
    refWeight !== null && heightCm !== null ? computeBmi(refWeight, heightCm) : null;
  const goalBmi =
    goalWeightKg !== null && heightCm !== null ? computeBmi(goalWeightKg, heightCm) : null;

  const leanRes =
    refWeight !== null && latestBodyFatPct !== null && heightCm !== null
      ? computeLeanMassAndFfmi(refWeight, latestBodyFatPct, heightCm)
      : null;
  const leanMassKg =
    leanRes?.leanMassKg ??
    (refWeight !== null && latestBodyFatPct !== null
      ? round1(refWeight * (1 - latestBodyFatPct / 100))
      : null);
  const fatMassKg =
    refWeight !== null && leanMassKg !== null ? round1(refWeight - leanMassKg) : null;

  const bmrKcal =
    refWeight !== null &&
    heightCm !== null &&
    ageYears !== null &&
    (sex === 'male' || sex === 'female')
      ? computeBmrKcal({ weightKg: refWeight, heightCm, ageYears, sex })
      : null;

  // Perimeters & Morphology
  const waistStat = buildPerimeterStat('waist', en ? 'Waist' : 'Cintura', series, heightCm, sex, (p) => p.waistCm);
  const chestStat = buildPerimeterStat('chest', en ? 'Chest' : 'Pecho', series, heightCm, sex, (p) => p.chestCm);
  const hipStat = buildPerimeterStat('hip', en ? 'Hip' : 'Cadera', series, heightCm, sex, (p) => p.hipCm);
  const armStat = buildPerimeterStat('arm', en ? 'Arm' : 'Brazo', series, heightCm, sex, (p) => p.armCm);
  const thighStat = buildPerimeterStat('thigh', en ? 'Thigh' : 'Muslo', series, heightCm, sex, (p) => p.thighCm);

  const whtrRes =
    waistStat.latestCm !== null && heightCm !== null
      ? computeWhtr(waistStat.latestCm, heightCm)
      : null;
  const vTaperRatio =
    chestStat.latestCm !== null && waistStat.latestCm !== null
      ? computeVTaperRatio(chestStat.latestCm, waistStat.latestCm)
      : null;
  const whr =
    waistStat.latestCm !== null && hipStat.latestCm !== null
      ? computeWaistToHipRatio(waistStat.latestCm, hipStat.latestCm)
      : null;
  const rfmBodyFatPct =
    waistStat.latestCm !== null && heightCm !== null && sex !== null
      ? computeRfmBodyFatPct({ heightCm, waistCm: waistStat.latestCm, sex })
      : null;
  const biaVsRfmDeltaPct =
    latestBodyFatPct !== null &&
    rfmBodyFatPct !== null &&
    latestFatPt !== null &&
    waistStat.latestDateIso !== null &&
    daysDistanceIso(latestFatPt.dateIso, waistStat.latestDateIso) <= 14
      ? round1(latestBodyFatPct - rfmBodyFatPct)
      : null;

  // Tissue partition across 5 windows
  const tissuePartitionByWindow: Record<BodyTelemetryWindow, BodyTissuePartitionWindowDTO> = {
    '30d': computeTissuePartitionForWindow(series, '30d', todayIso, locale),
    '90d': computeTissuePartitionForWindow(series, '90d', todayIso, locale),
    '180d': computeTissuePartitionForWindow(series, '180d', todayIso, locale),
    '365d': computeTissuePartitionForWindow(series, '365d', todayIso, locale),
    all: computeTissuePartitionForWindow(series, 'all', todayIso, locale),
  };

  const energyFlux28d = computeEnergyFlux28d(ctx.sqlite, todayIso, emaSeries, bmrKcal);
  const relativePerformance = computeRelativePerformance90d(
    ctx.sqlite,
    todayIso,
    refWeight,
    emaSeries,
    emaByDate,
    locale
  );

  const perimeterReminder: BodyPerimeterReminderDTO =
    settingsSnapshot.perimeterReminder ??
    computePerimeterReminderState({
      todayIso,
      enabled: false,
      intervalDays: DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
      eveTime: DEFAULT_PERIMETER_REMINDER_EVE_TIME,
      dayTime: DEFAULT_PERIMETER_REMINDER_DAY_TIME,
      nextDateOverride: null,
      lastMeasuredDateIso: getLastPerimeterMeasuredDateIso(ctx.sqlite, todayIso),
      ntfyConfigured: false,
      lastEveSentFor: null,
      lastDaySentFor: null,
    });

  const plateau = detectWeightPlateau({
    series: series.map((p) => ({
      dateIso: p.dateIso,
      rawWeightKg: p.rawWeightKg,
      emaWeightKg: p.emaWeightKg,
      emaExactKg: emaExactByDate.get(p.dateIso) ?? null,
    })),
    todayIso,
    goalWeightKg,
  });

  return {
    todayIso,
    plateau,
    perimeterReminder,
    profile: {
      birthDate,
      sex,
      heightCm,
      ageYears,
      estimatedMaxHrBpm,
      bmrKcal,
      goalWeightKg,
    },
    weightKinetics: {
      latestRawWeightKg,
      latestDateIso,
      latestEmaWeightKg,
      hydrationNoiseKg,
      hydrationStd30dKg,
      weeklyRateKg,
      weeklyRatePctBw,
      delta30dEmaKg,
      delta90dEmaKg,
      goalDeltaKg,
      etaWeeks,
      etaDateIso,
    },
    composition: {
      latestBodyFatPct,
      rfmBodyFatPct,
      biaVsRfmDeltaPct,
      leanMassKg,
      fatMassKg,
      latestMuscleMassKg,
      bmi,
      goalBmi,
      ffmi: leanRes?.ffmi ?? null,
      normalizedFfmi: leanRes?.normalizedFfmi ?? null,
    },
    tissuePartitionByWindow,
    morphology: {
      whtr: whtrRes?.ratio ?? null,
      whtrCategory: whtrRes?.category ?? null,
      vTaperRatio,
      whr,
      perimeters: {
        waist: waistStat,
        chest: chestStat,
        hip: hipStat,
        arm: armStat,
        thigh: thighStat,
      },
    },
    energyFlux28d,
    relativePerformance,
    series,
  };
}
