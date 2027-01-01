import { computePerimeterReference } from '../../../../shared/body-metrics.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  BiologicalSex,
  BodyPerimeterReminderDTO,
  BodyPerimeterStatDTO,
  BodyTelemetrySeriesPointDTO,
  BodyTelemetryWindow,
  BodyTissuePartitionWindowDTO,
} from '../../../../shared/types.js';
import { daysDistanceIso, shiftDateIso } from '../../../utils/time.js';
import { daysBetweenInclusive, round1, round2 } from '../../analytics/health-features.js';

export interface BodyTelemetrySettingsSnapshot {
  birthDate: string | null;
  sex: BiologicalSex | null;
  heightCm: number | null;
  goalWeightKg: number | null;
  perimeterReminder?: BodyPerimeterReminderDTO;
}

export interface RawBodyRow {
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

export function mergeDailyBodyRows(rows: RawBodyRow[]): RawBodyRow[] {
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

export function findClosestValue(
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

export function buildPerimeterStat(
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

export function computeTissuePartitionForWindow(
  series: BodyTelemetrySeriesPointDTO[],
  windowKey: BodyTelemetryWindow,
  todayIso: string,
  locale: AppLocale = 'es'
): BodyTissuePartitionWindowDTO {
  const en = locale === 'en';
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
      title: en ? 'Not enough composition data in window' : 'Sin composición suficiente en la ventana',
      summary: en
        ? 'Log at least two weigh-ins with body weight and body fat % in this period to estimate lean vs. fat tissue partition.'
        : 'Registra al menos dos mediciones con peso y % de grasa en este periodo para calcular la partición entre masa magra y grasa.',
    };
  }

  const firstPt = compSlice.at(0)!;
  const lastPt = compSlice.at(-1)!;
  const actualSpan = daysBetweenInclusive(firstPt.dateIso, lastPt.dateIso);

  const avgOptional = (a: number | null, b: number | null): number | null => {
    if (a !== null && b !== null) return (a + b) / 2;
    return a ?? b;
  };
  const pointWeight = (p: BodyTelemetrySeriesPointDTO): number =>
    p.emaWeightKg ?? p.rawWeightKg ?? round1(p.leanMassKg! + p.fatMassKg!);

  let startWeight: number;
  let endWeight: number;
  let startLean: number;
  let endLean: number;
  let startFat: number;
  let endFat: number;
  let startFfmi: number | null;
  let endFfmi: number | null;

  if (compSlice.length >= 4) {
    const s0 = compSlice[0]!;
    const s1 = compSlice[1]!;
    const e0 = compSlice[compSlice.length - 2]!;
    const e1 = compSlice[compSlice.length - 1]!;
    startWeight = (pointWeight(s0) + pointWeight(s1)) / 2;
    endWeight = (pointWeight(e0) + pointWeight(e1)) / 2;
    startLean = (s0.leanMassKg! + s1.leanMassKg!) / 2;
    endLean = (e0.leanMassKg! + e1.leanMassKg!) / 2;
    startFat = (s0.fatMassKg! + s1.fatMassKg!) / 2;
    endFat = (e0.fatMassKg! + e1.fatMassKg!) / 2;
    startFfmi = avgOptional(s0.ffmi, s1.ffmi);
    endFfmi = avgOptional(e0.ffmi, e1.ffmi);
  } else {
    startWeight = pointWeight(firstPt);
    endWeight = pointWeight(lastPt);
    startLean = firstPt.leanMassKg!;
    endLean = lastPt.leanMassKg!;
    startFat = firstPt.fatMassKg!;
    endFat = lastPt.fatMassKg!;
    startFfmi = firstPt.ffmi;
    endFfmi = lastPt.ffmi;
  }

  const deltaWeightKg = round1(endWeight - startWeight);
  const deltaLeanMassKg = round1(endLean - startLean);
  const deltaFatMassKg = round1(endFat - startFat);
  const deltaFfmi =
    endFfmi !== null && startFfmi !== null ? round2(endFfmi - startFfmi) : null;

  let leanSharePct: number | null = null;
  if (Math.abs(deltaWeightKg) >= 0.3) {
    leanSharePct = Math.max(
      0,
      Math.min(100, Math.round((Math.abs(deltaLeanMassKg) / Math.abs(deltaWeightKg)) * 100))
    );
  }

  let phase: BodyTissuePartitionWindowDTO['phase'] = 'maintenance';
  let title = en ? 'Body weight maintenance' : 'Mantenimiento corporal';
  let summary = en
    ? `Stable weight (${deltaWeightKg > 0 ? `+${deltaWeightKg}` : deltaWeightKg} kg over ${actualSpan}d) with minimal tissue shifts.`
    : `Peso estable (${deltaWeightKg > 0 ? `+${deltaWeightKg}` : deltaWeightKg} kg en ${actualSpan}d) con variaciones mínimas de tejido.`;

  if (deltaWeightKg <= -0.4) {
    const absLoss = Math.abs(deltaWeightKg);
    const fatLossShare = Math.max(0, Math.min(100, Math.round((-deltaFatMassKg / absLoss) * 100)));
    leanSharePct = Math.max(0, Math.min(100, Math.round((-deltaLeanMassKg / absLoss) * 100)));
    if (fatLossShare >= 75 || deltaLeanMassKg >= -0.2) {
      phase = 'muscle_preserving_cut';
      title = en ? 'Muscle-preserving cut' : 'Definición preservando músculo';
      summary = en
        ? `Down ${deltaWeightKg} kg over ${actualSpan}d with ${fatLossShare}% coming from fat tissue (${deltaFatMassKg} kg).`
        : `Bajada de ${deltaWeightKg} kg en ${actualSpan}d con ${fatLossShare}% procedente de tejido graso (${deltaFatMassKg} kg).`;
    } else {
      phase = 'catabolic_cut';
      title = en ? 'Weight loss with lean tissue drop' : 'Pérdida con arrastre magro';
      summary = en
        ? `Down ${deltaWeightKg} kg over ${actualSpan}d where ${leanSharePct}% came from lean mass (${deltaLeanMassKg} kg).`
        : `Bajada de ${deltaWeightKg} kg en ${actualSpan}d donde el ${leanSharePct}% corresponde a masa magra (${deltaLeanMassKg} kg).`;
    }
  } else if (deltaWeightKg >= 0.4) {
    const gainShare = deltaWeightKg > 0 ? (deltaLeanMassKg / deltaWeightKg) * 100 : 0;
    leanSharePct = Math.max(0, Math.min(100, Math.round(gainShare)));
    if (gainShare >= 55) {
      phase = 'clean_bulk';
      title = en ? 'Clean surplus' : 'Superávit limpio';
      summary = en
        ? `Of +${deltaWeightKg} kg gained over ${actualSpan}d, ${leanSharePct}% is lean mass (+${deltaLeanMassKg} kg).`
        : `De +${deltaWeightKg} kg ganados en ${actualSpan}d, un ${leanSharePct}% corresponde a masa magra (+${deltaLeanMassKg} kg).`;
    } else {
      phase = 'hyper_bulk';
      title = en ? 'Surplus with excess fat gain' : 'Superávit con exceso graso';
      const leanLabel = deltaLeanMassKg >= 0 ? `+${deltaLeanMassKg}` : `${deltaLeanMassKg}`;
      summary = en
        ? `Up +${deltaWeightKg} kg over ${actualSpan}d with a high share of fat mass (+${deltaFatMassKg} kg vs ${leanLabel} kg lean).`
        : `Aumento de +${deltaWeightKg} kg en ${actualSpan}d con alta proporción de masa grasa (+${deltaFatMassKg} kg vs ${leanLabel} kg magra).`;
    }
  } else if (deltaLeanMassKg >= 0.2 && deltaFatMassKg <= -0.2) {
    phase = 'recomp';
    title = en ? 'Body recomposition' : 'Recomposición corporal';
    summary = en
      ? `Gained ${deltaLeanMassKg > 0 ? `+${deltaLeanMassKg}` : deltaLeanMassKg} kg lean mass and lost ${deltaFatMassKg} kg fat over ${actualSpan}d.`
      : `Ganancia de ${deltaLeanMassKg > 0 ? `+${deltaLeanMassKg}` : deltaLeanMassKg} kg de masa magra y reducción de ${deltaFatMassKg} kg de grasa en ${actualSpan}d.`;
  }

  if (
    (windowKey === '30d' || actualSpan < 14) &&
    (phase === 'catabolic_cut' || phase === 'hyper_bulk')
  ) {
    return {
      spanDays: actualSpan,
      deltaWeightKg,
      deltaLeanMassKg,
      deltaFatMassKg,
      deltaFfmi,
      leanSharePct,
      phase: 'insufficient_data',
      title: en ? 'Window too short for BIA partition' : 'Ventana corta para partición BIA',
      summary: en
        ? 'Over 30 days bioimpedance fluctuates with intracellular water and glycogen; review >= 90-day windows to confirm lean loss or excess fat gain.'
        : 'En 30 días la bioimpedancia fluctúa con el agua intracelular y el glucógeno; conviene revisar ventanas de ≥ 90 días para confirmar pérdida magra o exceso graso.',
    };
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
