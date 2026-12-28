import {
  computeAgeYears,
  computeBmi,
  computeBmrKcal,
  computeEstimatedMaxHrBpm,
  computeLeanMassAndFfmi,
  computePerimeterReference,
  computeRfmBodyFatPct,
  computeVTaperRatio,
  computeWaistToHipRatio,
  computeWeightEmaSeries,
  computeWhtr,
  detectWeightPlateau,
  isValidIsoCalendarDate,
} from '../../../shared/body-metrics.js';
import {
  formatClimbingRouteLabel,
  normalizeClimbingColors,
} from '../../../shared/climbing.js';
import {
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
} from '../../../shared/defaults.js';
import type {
  BiologicalSex,
  BodyPerimeterReminderDTO,
  BodyPerimeterStatDTO,
  BodyRelativeLiftDTO,
  BodyTelemetryDTO,
  BodyTelemetrySeriesPointDTO,
  BodyTelemetryWindow,
  BodyTissuePartitionWindowDTO,
  ExerciseEquipment,
  MuscleGroup,
} from '../../../shared/types.js';
import { daysDistanceIso, getTodayIsoMadrid, shiftDateIso } from '../../utils/time.js';
import { daysBetweenInclusive, mean, round1, round2, stdDev } from '../analytics/health-features.js';
import {
  computePerimeterReminderState,
  getLastPerimeterMeasuredDateIso,
} from '../perimeter-reminder.js';
import { computeEstimated1Rm, getEquipmentLoadMultiplier, type FitnessDbContext } from './shared.js';

export interface BodyTelemetrySettingsSnapshot {
  birthDate: string | null;
  sex: BiologicalSex | null;
  heightCm: number | null;
  goalWeightKg: number | null;
  perimeterReminder?: BodyPerimeterReminderDTO;
}

interface RawBodyRow {
  id: number;
  date_iso: string;
  measured_at: number;
  source: string;
  weight_kg: number | null;
  body_fat_pct: number | null;
  muscle_mass_kg: number | null;
  waist_cm: number | null;
  chest_cm: number | null;
  hip_cm: number | null;
  arm_cm: number | null;
  thigh_cm: number | null;
}

function scoreRowCompleteness(r: RawBodyRow): number {
  let score = 0;
  if (r.weight_kg != null) score += 2;
  if (r.body_fat_pct != null) score += 2;
  if (r.muscle_mass_kg != null) score += 1;
  if (r.waist_cm != null) score += 2;
  if (r.chest_cm != null) score += 1;
  if (r.hip_cm != null) score += 1;
  if (r.arm_cm != null) score += 1;
  if (r.thigh_cm != null) score += 1;
  if (r.source === 'manual') score += 0.5;
  return score;
}

function mergeDailyBodyRows(rows: RawBodyRow[]): RawBodyRow[] {
  const byDate = new Map<string, RawBodyRow[]>();
  for (const r of rows) {
    const arr = byDate.get(r.date_iso);
    if (arr) arr.push(r);
    else byDate.set(r.date_iso, [r]);
  }

  const merged: RawBodyRow[] = [];
  for (const [dateIso, list] of [...byDate.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    const sorted = [...list].sort(
      (a, b) =>
        scoreRowCompleteness(b) - scoreRowCompleteness(a) ||
        b.measured_at - a.measured_at ||
        b.id - a.id
    );
    const pick = <K extends keyof RawBodyRow>(key: K): RawBodyRow[K] => {
      for (const item of sorted) {
        if (item[key] != null) return item[key];
      }
      return null as RawBodyRow[K];
    };
    const top = sorted[0]!;
    merged.push({
      id: top.id,
      date_iso: dateIso,
      measured_at: top.measured_at,
      source: top.source,
      weight_kg: pick('weight_kg'),
      body_fat_pct: pick('body_fat_pct'),
      muscle_mass_kg: pick('muscle_mass_kg'),
      waist_cm: pick('waist_cm'),
      chest_cm: pick('chest_cm'),
      hip_cm: pick('hip_cm'),
      arm_cm: pick('arm_cm'),
      thigh_cm: pick('thigh_cm'),
    });
  }

  return merged;
}

function findClosestValue(
  series: BodyTelemetrySeriesPointDTO[],
  targetIso: string,
  minIso: string,
  maxIso: string,
  getter: (p: BodyTelemetrySeriesPointDTO) => number | null
): number | null {
  const candidates = series
    .filter((p) => {
      const val = getter(p);
      return val != null && p.dateIso >= minIso && p.dateIso <= maxIso;
    })
    .map((p) => ({
      val: getter(p)!,
      dist: daysDistanceIso(p.dateIso, targetIso),
    }))
    .sort((a, b) => a.dist - b.dist);
  return candidates.length > 0 ? candidates[0]!.val : null;
}

function buildPerimeterStat(
  key: BodyPerimeterStatDTO['key'],
  label: string,
  series: BodyTelemetrySeriesPointDTO[],
  heightCm: number | null,
  sex: BiologicalSex | null,
  getter: (p: BodyTelemetrySeriesPointDTO) => number | null
): BodyPerimeterStatDTO {
  const valid = series.filter((p) => getter(p) != null);
  const latest = valid.at(-1) ?? null;
  const latestCm = latest ? round1(getter(latest)!) : null;
  const latestDateIso = latest?.dateIso ?? null;

  const ref30 = latest
    ? findClosestValue(
        series,
        shiftDateIso(latest.dateIso, -30),
        shiftDateIso(latest.dateIso, -45),
        shiftDateIso(latest.dateIso, -18),
        getter
      )
    : null;
  const ref90 = latest
    ? findClosestValue(
        series,
        shiftDateIso(latest.dateIso, -90),
        shiftDateIso(latest.dateIso, -115),
        shiftDateIso(latest.dateIso, -65),
        getter
      )
    : null;

  const vals = valid.map((p) => getter(p)!);
  const ref = computePerimeterReference({ key, latestCm, heightCm, sex });
  return {
    key,
    label,
    latestCm,
    latestDateIso,
    delta30dCm: latestCm !== null && ref30 !== null ? round1(latestCm - ref30) : null,
    delta90dCm: latestCm !== null && ref90 !== null ? round1(latestCm - ref90) : null,
    minCm: vals.length > 0 ? round1(Math.min(...vals)) : null,
    maxCm: vals.length > 0 ? round1(Math.max(...vals)) : null,
    pctOfHeight:
      latestCm !== null && heightCm !== null && heightCm > 0
        ? round1((latestCm / heightCm) * 100)
        : null,
    referencePctOfHeight: ref.referencePctOfHeight,
    referenceCm: ref.referenceCm,
    referenceIndex: ref.referenceIndex,
  };
}

function computeTissuePartitionForWindow(
  series: BodyTelemetrySeriesPointDTO[],
  windowKey: BodyTelemetryWindow,
  todayIso: string
): BodyTissuePartitionWindowDTO {
  const windowDaysMap: Record<BodyTelemetryWindow, number> = {
    '30d': 30,
    '90d': 90,
    '180d': 180,
    '365d': 365,
    all: 3650,
  };
  const spanDays = windowDaysMap[windowKey];
  const cutoffIso = windowKey === 'all' ? '0000-01-01' : shiftDateIso(todayIso, -(spanDays - 1));
  const slice = series.filter((p) => p.dateIso >= cutoffIso);
  const weightSlice = slice.filter((p) => (p.emaWeightKg ?? p.rawWeightKg) !== null);
  const compSlice = slice.filter((p) => p.leanMassKg !== null && p.fatMassKg !== null);

  if (compSlice.length < 2) {
    const firstW = weightSlice.at(0);
    const lastW = weightSlice.at(-1);
    const deltaW =
      firstW && lastW && weightSlice.length >= 2
        ? round1((lastW.emaWeightKg ?? lastW.rawWeightKg!) - (firstW.emaWeightKg ?? firstW.rawWeightKg!))
        : null;
    return {
      spanDays:
        firstW && lastW ? daysBetweenInclusive(firstW.dateIso, lastW.dateIso) : spanDays,
      deltaWeightKg: deltaW,
      deltaLeanMassKg: null,
      deltaFatMassKg: null,
      deltaFfmi: null,
      leanSharePct: null,
      phase: 'insufficient_data',
      title: 'Sin composición suficiente en la ventana',
      summary:
        'Registra al menos dos mediciones con peso y % de grasa en este periodo para calcular la partición entre masa magra y grasa.',
    };
  }

  const start = compSlice.at(0)!;
  const end = compSlice.at(-1)!;
  const actualSpan = daysBetweenInclusive(start.dateIso, end.dateIso);
  const startWeight =
    start.emaWeightKg ?? start.rawWeightKg ?? round1(start.leanMassKg! + start.fatMassKg!);
  const endWeight =
    end.emaWeightKg ?? end.rawWeightKg ?? round1(end.leanMassKg! + end.fatMassKg!);
  const deltaWeightKg = round1(endWeight - startWeight);
  const deltaLeanMassKg = round1(end.leanMassKg! - start.leanMassKg!);
  const deltaFatMassKg = round1(end.fatMassKg! - start.fatMassKg!);
  const deltaFfmi =
    end.ffmi !== null && start.ffmi !== null ? round2(end.ffmi - start.ffmi) : null;

  let leanSharePct: number | null = null;
  if (Math.abs(deltaWeightKg) >= 0.3) {
    leanSharePct = Math.max(
      0,
      Math.min(100, Math.round((Math.abs(deltaLeanMassKg) / Math.abs(deltaWeightKg)) * 100))
    );
  }

  let phase: BodyTissuePartitionWindowDTO['phase'] = 'maintenance';
  let title = 'Mantenimiento corporal';
  let summary = `Peso estable (${deltaWeightKg > 0 ? `+${deltaWeightKg}` : deltaWeightKg} kg en ${actualSpan}d) con variaciones mínimas de tejido.`;

  if (deltaWeightKg <= -0.4) {
    const absLoss = Math.abs(deltaWeightKg);
    const fatLossShare = Math.max(0, Math.min(100, Math.round((-deltaFatMassKg / absLoss) * 100)));
    leanSharePct = Math.max(0, Math.min(100, Math.round((-deltaLeanMassKg / absLoss) * 100)));
    if (fatLossShare >= 75 || deltaLeanMassKg >= -0.2) {
      phase = 'muscle_preserving_cut';
      title = 'Definición preservando músculo';
      summary = `Bajada de ${deltaWeightKg} kg en ${actualSpan}d con ${fatLossShare}% procedente de tejido graso (${deltaFatMassKg} kg).`;
    } else {
      phase = 'catabolic_cut';
      title = 'Pérdida con arrastre magro';
      summary = `Bajada de ${deltaWeightKg} kg en ${actualSpan}d donde el ${leanSharePct}% corresponde a masa magra (${deltaLeanMassKg} kg).`;
    }
  } else if (deltaWeightKg >= 0.4) {
    const gainShare = deltaWeightKg > 0 ? (deltaLeanMassKg / deltaWeightKg) * 100 : 0;
    leanSharePct = Math.max(0, Math.min(100, Math.round(gainShare)));
    if (gainShare >= 55) {
      phase = 'clean_bulk';
      title = 'Superávit limpio';
      summary = `De +${deltaWeightKg} kg ganados en ${actualSpan}d, un ${leanSharePct}% corresponde a masa magra (+${deltaLeanMassKg} kg).`;
    } else {
      phase = 'hyper_bulk';
      title = 'Superávit con exceso graso';
      const leanLabel = deltaLeanMassKg >= 0 ? `+${deltaLeanMassKg}` : `${deltaLeanMassKg}`;
      summary = `Aumento de +${deltaWeightKg} kg en ${actualSpan}d con alta proporción de masa grasa (+${deltaFatMassKg} kg vs ${leanLabel} kg magra).`;
    }
  } else if (deltaLeanMassKg >= 0.2 && deltaFatMassKg <= -0.2) {
    phase = 'recomp';
    title = 'Recomposición corporal';
    summary = `Ganancia de ${deltaLeanMassKg > 0 ? `+${deltaLeanMassKg}` : deltaLeanMassKg} kg de masa magra y reducción de ${deltaFatMassKg} kg de grasa en ${actualSpan}d.`;
  }

  return {
    spanDays: actualSpan,
    deltaWeightKg,
    deltaLeanMassKg,
    deltaFatMassKg,
    deltaFfmi,
    leanSharePct,
    phase,
    title,
    summary,
  };
}

export function buildBodyTelemetry(
  ctx: FitnessDbContext,
  settingsSnapshot: BodyTelemetrySettingsSnapshot
): BodyTelemetryDTO {
  const todayIso = getTodayIsoMadrid(new Date(), ctx.timeZone);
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
       ORDER BY date_iso ASC, measured_at ASC, id ASC`
    )
    .all() as RawBodyRow[];

  const dailyRows = mergeDailyBodyRows(rawRows);
  const weightPoints = dailyRows
    .filter((r) => r.weight_kg != null && r.weight_kg > 0)
    .map((r) => ({ dateIso: r.date_iso, weightKg: r.weight_kg! }));
  const emaSeries = computeWeightEmaSeries(weightPoints, 0.2);
  const emaByDate = new Map(emaSeries.map((e) => [e.dateIso, e]));

  let lastKnownWeightForComp: number | null = null;
  const series: BodyTelemetrySeriesPointDTO[] = dailyRows.map((r) => {
    const emaPt = emaByDate.get(r.date_iso);
    const effectiveWeight = emaPt?.emaWeightKg ?? r.weight_kg ?? lastKnownWeightForComp;
    if (r.weight_kg != null) lastKnownWeightForComp = emaPt?.emaWeightKg ?? r.weight_kg;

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

  let weeklyRateKg: number | null = null;
  const emaPts = series.filter((p) => p.emaWeightKg !== null);
  if (emaPts.length >= 2) {
    const latestEma = emaPts.at(-1)!;
    const cutoff28 = shiftDateIso(latestEma.dateIso, -28);
    const in28 = emaPts.filter((p) => p.dateIso >= cutoff28);
    const refPt = in28.length >= 2 ? in28[0]! : emaPts[Math.max(0, emaPts.length - 5)]!;
    const spanDays = daysBetweenInclusive(refPt.dateIso, latestEma.dateIso) - 1;
    if (spanDays >= 3) {
      weeklyRateKg = round2(((latestEma.emaWeightKg! - refPt.emaWeightKg!) / spanDays) * 7);
    }
  }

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
  const waistStat = buildPerimeterStat('waist', 'Cintura', series, heightCm, sex, (p) => p.waistCm);
  const chestStat = buildPerimeterStat('chest', 'Pecho', series, heightCm, sex, (p) => p.chestCm);
  const hipStat = buildPerimeterStat('hip', 'Cadera', series, heightCm, sex, (p) => p.hipCm);
  const armStat = buildPerimeterStat('arm', 'Brazo', series, heightCm, sex, (p) => p.armCm);
  const thighStat = buildPerimeterStat('thigh', 'Muslo', series, heightCm, sex, (p) => p.thighCm);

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
    latestBodyFatPct !== null && rfmBodyFatPct !== null
      ? round1(latestBodyFatPct - rfmBodyFatPct)
      : null;

  // Tissue partition across 5 windows
  const tissuePartitionByWindow: Record<BodyTelemetryWindow, BodyTissuePartitionWindowDTO> = {
    '30d': computeTissuePartitionForWindow(series, '30d', todayIso),
    '90d': computeTissuePartitionForWindow(series, '90d', todayIso),
    '180d': computeTissuePartitionForWindow(series, '180d', todayIso),
    '365d': computeTissuePartitionForWindow(series, '365d', todayIso),
    all: computeTissuePartitionForWindow(series, 'all', todayIso),
  };

  // Energy flux (last 28 days from health_daily_logs)
  const start28 = shiftDateIso(todayIso, -27);
  const healthRows28 = ctx.sqlite
    .prepare(
      `SELECT steps, active_calories_kcal, total_calories_kcal
       FROM health_daily_logs
       WHERE date_iso >= ? AND date_iso <= ?`
    )
    .all(start28, todayIso) as Array<{
    steps: number | null;
    active_calories_kcal: number | null;
    total_calories_kcal: number | null;
  }>;

  const totalKcalVals = healthRows28
    .map((r) => r.total_calories_kcal)
    .filter((v): v is number => v != null && v > 0);
  const activeKcalVals = healthRows28
    .map((r) => r.active_calories_kcal)
    .filter((v): v is number => v != null && v >= 0);
  const stepsVals = healthRows28
    .map((r) => r.steps)
    .filter((v): v is number => v != null && v >= 0);

  const avgWatchTotalKcal = mean(totalKcalVals) !== null ? Math.round(mean(totalKcalVals)!) : null;
  const avgWatchActiveKcal =
    mean(activeKcalVals) !== null ? Math.round(mean(activeKcalVals)!) : null;
  const avgSteps = mean(stepsVals) !== null ? Math.round(mean(stepsVals)!) : null;
  const implicitDailyBalanceKcal =
    weeklyRateKg !== null ? Math.round((weeklyRateKg * 7700) / 7) : null;
  const inferredIntakeKcal =
    avgWatchTotalKcal !== null && implicitDailyBalanceKcal !== null
      ? Math.round(avgWatchTotalKcal + implicitDailyBalanceKcal)
      : null;
  const palRatio =
    avgWatchTotalKcal !== null && bmrKcal !== null && bmrKcal > 0
      ? round2(avgWatchTotalKcal / bmrKcal)
      : null;

  // Relative performance (last 90d strength + climbing)
  const start90 = shiftDateIso(todayIso, -89);
  const lifts: BodyRelativeLiftDTO[] = [];

  if (refWeight !== null && refWeight > 0) {
    const setRows = ctx.sqlite
      .prepare(
        `SELECT w.id AS workout_id, w.date_iso, s.exercise_id, e.name AS exercise_name,
                e.muscle_group, e.load_mode, COALESCE(s.equipment, e.equipment) AS equipment,
                s.weight_kg, s.reps
         FROM fitness_workout_sets s
         JOIN fitness_workouts w ON w.id = s.workout_id
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE w.date_iso >= ? AND w.date_iso <= ?
           AND s.is_completed = 1 AND s.set_type != 'warmup'
           AND e.load_mode = 'weight' AND s.weight_kg > 0 AND s.reps > 0
         ORDER BY w.date_iso ASC, w.started_at ASC`
      )
      .all(start90, todayIso) as Array<{
      workout_id: number;
      date_iso: string;
      exercise_id: number;
      exercise_name: string;
      muscle_group: string;
      load_mode: string;
      equipment: string | null;
      weight_kg: number;
      reps: number;
    }>;

    const emaLookupWeight = (dateIso: string): number => {
      const exact = emaByDate.get(dateIso)?.emaWeightKg;
      if (exact != null) return exact;
      const prior = [...emaSeries].reverse().find((e) => e.dateIso <= dateIso);
      return prior?.emaWeightKg ?? refWeight;
    };

    const byExercise = new Map<
      string,
      {
        exerciseId: number;
        name: string;
        muscleGroup: MuscleGroup;
        equipment: ExerciseEquipment | null;
        setsCount: number;
        sessions: Array<{ dateIso: string; bestE1Rm: number; bw: number }>;
      }
    >();

    const perWorkoutBest = new Map<
      string,
      {
        workoutId: number;
        dateIso: string;
        exerciseId: number;
        name: string;
        muscleGroup: MuscleGroup;
        equipment: ExerciseEquipment | null;
        setsCount: number;
        bestE1Rm: number;
      }
    >();

    for (const row of setRows) {
      const e1Rm = computeEstimated1Rm(
        row.weight_kg * getEquipmentLoadMultiplier(row.equipment),
        row.reps
      );
      if (e1Rm <= 0) continue;
      const key = `${row.exercise_id}::${row.equipment ?? 'none'}`;
      const wKey = `${row.workout_id}::${key}`;
      const existing = perWorkoutBest.get(wKey);
      if (!existing) {
        perWorkoutBest.set(wKey, {
          workoutId: row.workout_id,
          dateIso: row.date_iso,
          exerciseId: row.exercise_id,
          name: row.exercise_name,
          muscleGroup: row.muscle_group as MuscleGroup,
          equipment: (row.equipment as ExerciseEquipment | null) ?? null,
          setsCount: 1,
          bestE1Rm: e1Rm,
        });
      } else {
        existing.setsCount += 1;
        if (e1Rm > existing.bestE1Rm) existing.bestE1Rm = e1Rm;
      }
    }

    for (const item of perWorkoutBest.values()) {
      const key = `${item.exerciseId}::${item.equipment ?? 'none'}`;
      const bw = emaLookupWeight(item.dateIso);
      const cur = byExercise.get(key);
      if (!cur) {
        byExercise.set(key, {
          exerciseId: item.exerciseId,
          name: item.name,
          muscleGroup: item.muscleGroup,
          equipment: item.equipment,
          setsCount: item.setsCount,
          sessions: [{ dateIso: item.dateIso, bestE1Rm: item.bestE1Rm, bw }],
        });
      } else {
        cur.setsCount += item.setsCount;
        cur.sessions.push({ dateIso: item.dateIso, bestE1Rm: item.bestE1Rm, bw });
      }
    }

    const topExercises = [...byExercise.values()]
      .filter((e) => e.sessions.length >= 2)
      .sort((a, b) => b.setsCount - a.setsCount || b.sessions.length - a.sessions.length)
      .slice(0, 6);

    for (const ex of topExercises) {
      ex.sessions.sort((a, b) => a.dateIso.localeCompare(b.dateIso));
      const first = ex.sessions[0]!;
      const latest = ex.sessions.at(-1)!;
      const latestE1RmKg = round1(latest.bestE1Rm);
      const relativeRatioBw = round2(latest.bestE1Rm / refWeight);
      const firstRatio = first.bw > 0 ? first.bestE1Rm / first.bw : relativeRatioBw;
      const deltaRatio90d = round2(relativeRatioBw - firstRatio);
      const e1RmDelta = latest.bestE1Rm - first.bestE1Rm;
      const bwDelta = refWeight - first.bw;

      let driver: BodyRelativeLiftDTO['driver'] = 'stable';
      if (deltaRatio90d >= 0.03) {
        if (e1RmDelta > 1 && bwDelta < -0.4) driver = 'both';
        else if (bwDelta < -0.4 && e1RmDelta <= 1) driver = 'weight_down';
        else driver = 'strength_up';
      } else if (deltaRatio90d <= -0.03) {
        driver = 'regressing';
      }

      lifts.push({
        exerciseId: ex.exerciseId,
        name: ex.name,
        muscleGroup: ex.muscleGroup,
        equipment: ex.equipment,
        latestE1RmKg,
        relativeRatioBw,
        deltaRatio90d,
        driver,
      });
    }
  }

  // Climbing performance vs body weight (last 90d)
  const climbingRows = ctx.sqlite
    .prepare(
      `SELECT w.id AS workout_id, w.date_iso, r.colors_json, r.manual_grade, r.grade_score, r.is_completed
       FROM fitness_climbing_routes r
       JOIN fitness_workouts w ON w.id = r.workout_id
       WHERE w.date_iso >= ? AND w.date_iso <= ? AND r.is_completed = 1`
    )
    .all(start90, todayIso) as Array<{
    workout_id: number;
    date_iso: string;
    colors_json: string;
    manual_grade: string | null;
    grade_score: number;
    is_completed: number;
  }>;

  let climbing: BodyTelemetryDTO['relativePerformance']['climbing'] = null;
  if (climbingRows.length > 0) {
    const sessionsSet = new Set(climbingRows.map((r) => r.workout_id));
    const bestRow = [...climbingRows].sort((a, b) => b.grade_score - a.grade_score)[0]!;
    let bestColors: ReturnType<typeof normalizeClimbingColors> = [];
    try {
      bestColors = normalizeClimbingColors(JSON.parse(bestRow.colors_json));
    } catch {
      bestColors = [];
    }
    const bestGradeLabel = formatClimbingRouteLabel({
      colors: bestColors,
      manualGrade: bestRow.manual_grade,
    });

    const scores = climbingRows.map((r) => r.grade_score).filter((s) => s > 0).sort((a, b) => a - b);
    let consolidatedGradeLabel: string | null = null;
    if (scores.length > 0) {
      const medianScore = scores[Math.floor(scores.length * 0.6)]!;
      const closestRow = [...climbingRows].sort(
        (a, b) => Math.abs(a.grade_score - medianScore) - Math.abs(b.grade_score - medianScore)
      )[0]!;
      let cColors: ReturnType<typeof normalizeClimbingColors> = [];
      try {
        cColors = normalizeClimbingColors(JSON.parse(closestRow.colors_json));
      } catch {
        cColors = [];
      }
      consolidatedGradeLabel = formatClimbingRouteLabel({
        colors: cColors,
        manualGrade: closestRow.manual_grade,
      });
    }

    const weightAtBest =
      emaSeries.find((e) => e.dateIso === bestRow.date_iso)?.emaWeightKg ??
      [...emaSeries].reverse().find((e) => e.dateIso <= bestRow.date_iso)?.emaWeightKg ??
      null;
    const weightDeltaVsBestSendKg =
      refWeight !== null && weightAtBest !== null ? round1(refWeight - weightAtBest) : null;

    climbing = {
      sessions90d: sessionsSet.size,
      bestGradeLabel,
      consolidatedGradeLabel,
      weightAtBestSendKg: weightAtBest,
      weightDeltaVsBestSendKg,
    };
  }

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
    series,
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
    energyFlux28d: {
      bmrKcal,
      avgWatchTotalKcal,
      avgWatchActiveKcal,
      avgSteps,
      implicitDailyBalanceKcal,
      inferredIntakeKcal,
      palRatio,
      coverageDays: healthRows28.length,
    },
    relativePerformance: {
      lifts,
      climbing,
    },
    series,
  };
}
