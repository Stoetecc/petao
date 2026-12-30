import { median, round1, round2 } from './math.js';
import type { BiologicalSex, BodyWeightPlateauDTO } from './types.js';

function parseIsoCalendarDate(iso: string): { year: number; month: number; day: number } | null {
  const match = iso.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utc = new Date(Date.UTC(year, month - 1, day));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }
  return { year, month, day };
}

export function isValidIsoCalendarDate(iso: string): boolean {
  return parseIsoCalendarDate(iso) !== null;
}

export function computeAgeYears(birthDateIso: string, referenceDateIso: string): number | null {
  const birth = parseIsoCalendarDate(birthDateIso);
  const ref = parseIsoCalendarDate(referenceDateIso);
  if (!birth || !ref) return null;

  let age = ref.year - birth.year;
  if (ref.month < birth.month || (ref.month === birth.month && ref.day < birth.day)) {
    age -= 1;
  }
  if (age < 0 || age > 120) return null;
  return age;
}

export function computeBmi(weightKg: number, heightCm: number): number | null {
  if (!Number.isFinite(weightKg) || !Number.isFinite(heightCm)) return null;
  if (weightKg <= 0 || heightCm < 80 || heightCm > 250) return null;
  const heightM = heightCm / 100;
  return round1(weightKg / (heightM * heightM));
}

export function computeLeanMassAndFfmi(
  weightKg: number,
  bodyFatPct: number,
  heightCm: number
): { leanMassKg: number; ffmi: number; normalizedFfmi: number } | null {
  if (
    !Number.isFinite(weightKg) ||
    !Number.isFinite(bodyFatPct) ||
    !Number.isFinite(heightCm)
  ) {
    return null;
  }
  if (
    weightKg <= 0 ||
    bodyFatPct < 1 ||
    bodyFatPct > 75 ||
    heightCm < 80 ||
    heightCm > 250
  ) {
    return null;
  }

  const heightM = heightCm / 100;
  const leanMassRaw = weightKg * (1 - bodyFatPct / 100);
  const ffmiRaw = leanMassRaw / (heightM * heightM);
  const normalizedFfmiRaw = ffmiRaw + 6.1 * (1.8 - heightM);

  return {
    leanMassKg: round1(leanMassRaw),
    ffmi: round1(ffmiRaw),
    normalizedFfmi: round1(normalizedFfmiRaw),
  };
}

export function computeBmrKcal(params: {
  weightKg: number;
  heightCm: number;
  ageYears: number;
  sex: BiologicalSex;
}): number | null {
  const { weightKg, heightCm, ageYears, sex } = params;
  if (
    !Number.isFinite(weightKg) ||
    !Number.isFinite(heightCm) ||
    !Number.isFinite(ageYears)
  ) {
    return null;
  }
  if (weightKg <= 0 || heightCm < 80 || heightCm > 250 || ageYears < 0 || ageYears > 120) {
    return null;
  }
  if (sex === 'other') return null;

  const sexOffset = sex === 'male' ? 5 : -161;
  return Math.round(10 * weightKg + 6.25 * heightCm - 5 * ageYears + sexOffset);
}

export function computeEstimatedMaxHrBpm(ageYears: number): number | null {
  if (!Number.isFinite(ageYears) || ageYears < 0 || ageYears > 120) return null;
  return Math.round(208 - 0.7 * ageYears);
}

export type WhtrCategory = 'athletic' | 'healthy' | 'elevated' | 'high';

export function computeWhtr(
  waistCm: number,
  heightCm: number
): { ratio: number; category: WhtrCategory } | null {
  if (!Number.isFinite(waistCm) || !Number.isFinite(heightCm)) return null;
  if (waistCm < 30 || waistCm > 250 || heightCm < 80 || heightCm > 250) return null;
  const ratio = Math.round((waistCm / heightCm) * 100) / 100;
  let category: WhtrCategory = 'high';
  if (ratio < 0.43) category = 'athletic';
  else if (ratio < 0.5) category = 'healthy';
  else if (ratio < 0.55) category = 'elevated';
  return { ratio, category };
}

export function computeVTaperRatio(chestCm: number, waistCm: number): number | null {
  if (!Number.isFinite(chestCm) || !Number.isFinite(waistCm)) return null;
  if (chestCm < 30 || chestCm > 250 || waistCm < 30 || waistCm > 250) return null;
  return Math.round((chestCm / waistCm) * 100) / 100;
}

export function computeWaistToHipRatio(waistCm: number, hipCm: number): number | null {
  if (!Number.isFinite(waistCm) || !Number.isFinite(hipCm)) return null;
  if (waistCm < 30 || waistCm > 250 || hipCm < 30 || hipCm > 250) return null;
  return Math.round((waistCm / hipCm) * 100) / 100;
}

export type BodyPerimeterKey = 'waist' | 'chest' | 'hip' | 'arm' | 'thigh';

/**
 * Proporciones anatómicas atléticas de referencia (% sobre estatura) para mediciones relajadas.
 * Permiten normalizar cada eje del radar de simetría alrededor de 100% sin que brazo o muslo
 * queden aplastados frente a pecho, cintura y cadera.
 */
export const PERIMETER_REFERENCE_PCT_OF_HEIGHT: Record<
  'male' | 'female' | 'neutral',
  Record<BodyPerimeterKey, number>
> = {
  male: {
    waist: 45,
    chest: 57,
    hip: 54,
    arm: 19.5,
    thigh: 33,
  },
  female: {
    waist: 43,
    chest: 53,
    hip: 57,
    arm: 17.5,
    thigh: 33,
  },
  neutral: {
    waist: 44,
    chest: 55,
    hip: 55.5,
    arm: 18.5,
    thigh: 33,
  },
};

export function computePerimeterReference(params: {
  key: BodyPerimeterKey;
  latestCm: number | null;
  heightCm: number | null;
  sex: BiologicalSex | null;
}): {
  referencePctOfHeight: number;
  referenceCm: number | null;
  referenceIndex: number | null;
} {
  const { key, latestCm, heightCm, sex } = params;
  const profile = sex === 'male' ? 'male' : sex === 'female' ? 'female' : 'neutral';
  const referencePctOfHeight = PERIMETER_REFERENCE_PCT_OF_HEIGHT[profile][key];

  if (heightCm === null || !Number.isFinite(heightCm) || heightCm < 80 || heightCm > 250) {
    return { referencePctOfHeight, referenceCm: null, referenceIndex: null };
  }

  const referenceCmRaw = (referencePctOfHeight / 100) * heightCm;
  const referenceCm = round1(referenceCmRaw);

  if (latestCm === null || !Number.isFinite(latestCm) || latestCm <= 0) {
    return { referencePctOfHeight, referenceCm, referenceIndex: null };
  }

  const referenceIndex = round1((latestCm / referenceCmRaw) * 100);
  return { referencePctOfHeight, referenceCm, referenceIndex };
}

/**
 * Relative Fat Mass (Woolcott & Bergman, 2018) validated against DXA:
 * Male:   64 - 20 * (heightCm / waistCm)
 * Female: 76 - 20 * (heightCm / waistCm)
 */
export function computeRfmBodyFatPct(params: {
  heightCm: number;
  waistCm: number;
  sex: BiologicalSex;
}): number | null {
  const { heightCm, waistCm, sex } = params;
  if (!Number.isFinite(heightCm) || !Number.isFinite(waistCm)) return null;
  if (heightCm < 80 || heightCm > 250 || waistCm < 30 || waistCm > 250) return null;
  if (sex === 'other') return null;

  const base = sex === 'male' ? 64 : 76;
  const raw = base - 20 * (heightCm / waistCm);
  if (!Number.isFinite(raw)) return null;
  const clamped = Math.min(65, Math.max(2, raw));
  return round1(clamped);
}

export function computeWeightEmaSeries(
  points: Array<{ dateIso: string; weightKg: number }>,
  alpha = 0.2
): Array<{
  dateIso: string;
  rawWeightKg: number;
  emaWeightKg: number;
  emaExactKg: number;
  hydrationNoiseKg: number;
}> {
  if (points.length === 0) return [];
  const safeAlpha = Number.isFinite(alpha) ? Math.min(1, Math.max(0.05, alpha)) : 0.2;
  const dedupedByDate = new Map<string, { dateIso: string; weightKg: number }>();
  for (const pt of points) {
    if (!Number.isFinite(pt.weightKg) || pt.weightKg <= 0) continue;
    dedupedByDate.set(pt.dateIso, pt);
  }
  const sorted = Array.from(dedupedByDate.values()).sort((a, b) =>
    a.dateIso.localeCompare(b.dateIso)
  );
  if (sorted.length === 0) return [];

  const out: Array<{
    dateIso: string;
    rawWeightKg: number;
    emaWeightKg: number;
    emaExactKg: number;
    hydrationNoiseKg: number;
  }> = [];
  let ema = sorted[0]!.weightKg;
  for (let i = 0; i < sorted.length; i += 1) {
    const pt = sorted[i]!;
    if (i > 0) {
      const deltaDays = Math.max(1, diffIsoDaysUtc(sorted[i - 1]!.dateIso, pt.dateIso) ?? 1);
      const effAlpha = 1 - Math.pow(1 - safeAlpha, deltaDays);
      ema = effAlpha * pt.weightKg + (1 - effAlpha) * ema;
    }
    const rawRounded = round1(pt.weightKg);
    const emaRounded = round1(ema);
    const noise = Math.round((pt.weightKg - ema) * 100) / 100;
    out.push({
      dateIso: pt.dateIso,
      rawWeightKg: rawRounded,
      emaWeightKg: emaRounded,
      emaExactKg: ema,
      hydrationNoiseKg: noise,
    });
  }
  return out;
}

function diffIsoDaysUtc(fromIso: string, toIso: string): number | null {
  const from = parseIsoCalendarDate(fromIso);
  const to = parseIsoCalendarDate(toIso);
  if (!from || !to) return null;
  const fromMs = Date.UTC(from.year, from.month - 1, from.day);
  const toMs = Date.UTC(to.year, to.month - 1, to.day);
  return Math.round((toMs - fromMs) / 86_400_000);
}

function computeTheilSenSlope(
  points: ReadonlyArray<{ x: number; y: number }>
): { slope: number; xMed: number; yMed: number } | null {
  if (points.length < 2) return null;
  const slopes: number[] = [];
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 1; j < points.length; j += 1) {
      const dx = points[j]!.x - points[i]!.x;
      if (dx === 0) continue;
      slopes.push((points[j]!.y - points[i]!.y) / dx);
    }
  }
  const slope = median(slopes);
  const xMed = median(points.map((p) => p.x));
  const yMed = median(points.map((p) => p.y));
  if (slope === null || xMed === null || yMed === null) return null;
  return { slope, xMed, yMed };
}

function computeQuantile(sorted: ReadonlyArray<number>, q: number): number {
  if (sorted.length === 0) return 0;
  if (sorted.length === 1) return sorted[0]!;
  const pos = (sorted.length - 1) * q;
  const base = Math.floor(pos);
  const rest = pos - base;
  const lower = sorted[base]!;
  const upper = sorted[Math.min(sorted.length - 1, base + 1)]!;
  return lower + rest * (upper - lower);
}

/**
 * Calcula la pendiente semanal robusta (kg/semana) mediante regresión Theil-Sen
 * sobre la serie EMA dentro de una ventana temporal acotada.
 */
export function computeRobustWeeklyWeightRateKg(
  points: ReadonlyArray<{ dateIso: string; emaWeightKg: number | null; emaExactKg?: number | null }>,
  options?: {
    anchorDateIso?: string;
    windowDays?: number;
    minSpanDays?: number;
    minPoints?: number;
  }
): number | null {
  const windowDays = options?.windowDays ?? 28;
  const minSpanDays = options?.minSpanDays ?? 12;
  const minPoints = options?.minPoints ?? 3;

  const dedupedByDate = new Map<string, { dateIso: string; val: number }>();
  for (const p of points) {
    const val = p.emaExactKg ?? p.emaWeightKg;
    if (val === null || !Number.isFinite(val) || val <= 0) continue;
    if (parseIsoCalendarDate(p.dateIso) === null) continue;
    dedupedByDate.set(p.dateIso, { dateIso: p.dateIso, val });
  }
  const valid = Array.from(dedupedByDate.values()).sort((a, b) =>
    a.dateIso.localeCompare(b.dateIso)
  );
  if (valid.length < minPoints) return null;

  const latestPt = valid[valid.length - 1]!;
  const anchorIso = options?.anchorDateIso ?? latestPt.dateIso;
  const daysFromLatestToAnchor = diffIsoDaysUtc(latestPt.dateIso, anchorIso);
  if (daysFromLatestToAnchor === null || daysFromLatestToAnchor > windowDays) {
    return null;
  }

  const inWin = valid.filter((p) => {
    const d = diffIsoDaysUtc(p.dateIso, anchorIso);
    return d !== null && d >= 0 && d <= windowDays;
  });
  if (inWin.length < minPoints) return null;

  const firstPt = inWin[0]!;
  const lastPt = inWin[inWin.length - 1]!;
  const spanDays = diffIsoDaysUtc(firstPt.dateIso, lastPt.dateIso);
  if (spanDays === null || spanDays < minSpanDays) return null;

  const xy = inWin.map((p) => ({
    x: diffIsoDaysUtc(firstPt.dateIso, p.dateIso) ?? 0,
    y: p.val,
  }));
  const ts = computeTheilSenSlope(xy);
  if (!ts) return null;
  return round2(ts.slope * 7);
}

/**
 * Detecta una meseta calmada de peso sobre la tendencia EMA (>= 14 días, >= 6 pesajes,
 * sin huecos > 7 días, pendiente Theil-Sen favorable < 0,1 % BW/sem, sin deriva contraria
 * > 0,25 % BW/sem y residuos acotados en MAD y P90-P10) únicamente cuando existe un
 * objetivo activo de pérdida o ganancia (>= 1,0 kg de distancia).
 */
export function detectWeightPlateau(params: {
  series: ReadonlyArray<{
    dateIso: string;
    rawWeightKg: number | null;
    emaWeightKg: number | null;
    emaExactKg?: number | null;
  }>;
  todayIso: string;
  goalWeightKg: number | null;
}): BodyWeightPlateauDTO | null {
  const { series, todayIso, goalWeightKg } = params;
  if (goalWeightKg === null || !Number.isFinite(goalWeightKg) || goalWeightKg <= 0) {
    return null;
  }

  const weighIns = series
    .map((p) => {
      const exact = p.emaExactKg ?? p.emaWeightKg;
      return { dateIso: p.dateIso, rawWeightKg: p.rawWeightKg, exact };
    })
    .filter(
      (p): p is { dateIso: string; rawWeightKg: number; exact: number } =>
        p.rawWeightKg !== null &&
        Number.isFinite(p.rawWeightKg) &&
        p.rawWeightKg > 0 &&
        p.exact !== null &&
        Number.isFinite(p.exact) &&
        p.exact > 0
    )
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  if (weighIns.length < 6) return null;

  const latest = weighIns[weighIns.length - 1]!;
  const latestVal = latest.exact;
  const daysSinceLatest = diffIsoDaysUtc(latest.dateIso, todayIso);
  if (daysSinceLatest === null || daysSinceLatest > 7) return null;

  const remainingToGoalKg = round1(goalWeightKg - latestVal);
  if (Math.abs(remainingToGoalKg) < 1.0) return null;

  const goalDirection: 'loss' | 'gain' = remainingToGoalKg < 0 ? 'loss' : 'gain';
  const maxBandKg = 0.005 * latestVal;
  const maxWeeklyRateKg = 0.001 * latestVal;
  const maxOppositeDriftKg = 0.0025 * latestVal;
  const maxMadKg = 0.0025 * latestVal;
  const maxBandP90P10Kg = 0.006 * latestVal;

  // Consider only last 90 days ending on latest weigh-in
  const candidates = weighIns.filter((p) => {
    const d = diffIsoDaysUtc(p.dateIso, latest.dateIso);
    return d !== null && d >= 0 && d <= 90;
  });
  if (candidates.length < 6) return null;

  // Guardia macro de 28 días contra retención hídrica transitoria (14d planos dentro de un déficit activo)
  const macroWeeklyRateKg = computeRobustWeeklyWeightRateKg(
    candidates.map((c) => ({ dateIso: c.dateIso, emaWeightKg: c.exact, emaExactKg: c.exact })),
    { anchorDateIso: latest.dateIso, windowDays: 28, minSpanDays: 20, minPoints: 5 }
  );
  const macroProgressTowardGoal =
    macroWeeklyRateKg !== null
      ? goalDirection === 'loss'
        ? -macroWeeklyRateKg
        : macroWeeklyRateKg
      : null;

  let bestStretch: BodyWeightPlateauDTO | null = null;
  const endIdx = candidates.length - 1;

  for (let startIdx = endIdx - 5; startIdx >= 0; startIdx -= 1) {
    const slice = candidates.slice(startIdx, endIdx + 1);
    // Reject if any gap between consecutive weigh-ins exceeds 7 days
    let hasBigGap = false;
    for (let i = 1; i < slice.length; i += 1) {
      const gap = diffIsoDaysUtc(slice[i - 1]!.dateIso, slice[i]!.dateIso);
      if (gap === null || gap > 7) {
        hasBigGap = true;
        break;
      }
    }
    if (hasBigGap) break;

    const first = slice[0]!;
    const durationDays = diffIsoDaysUtc(first.dateIso, latest.dateIso);
    if (durationDays === null || durationDays < 14) continue;
    if (
      macroProgressTowardGoal !== null &&
      macroProgressTowardGoal >= 0.0018 * latestVal &&
      durationDays < 24
    ) {
      continue;
    }

    let minEma = Infinity;
    let maxEma = -Infinity;
    for (const pt of slice) {
      if (pt.exact < minEma) minEma = pt.exact;
      if (pt.exact > maxEma) maxEma = pt.exact;
    }
    const bandSpanKg = maxEma - minEma;
    if (bandSpanKg > maxBandKg) continue;

    const xy = slice.map((pt) => ({
      x: diffIsoDaysUtc(first.dateIso, pt.dateIso) ?? 0,
      y: pt.exact,
    }));
    const ts = computeTheilSenSlope(xy);
    if (!ts) continue;

    const weeklyRateKg = ts.slope * 7;
    const progressTowardGoal = goalDirection === 'loss' ? -weeklyRateKg : weeklyRateKg;
    if (progressTowardGoal >= maxWeeklyRateKg) continue;
    if (-progressTowardGoal > maxOppositeDriftKg) continue;

    const endpointWeeklyRateKg = (latest.exact - first.exact) / (durationDays / 7);
    const endpointProgress =
      goalDirection === 'loss' ? -endpointWeeklyRateKg : endpointWeeklyRateKg;
    if (endpointProgress >= maxWeeklyRateKg) continue;

    const residuals = xy.map((pt) => pt.y - (ts.yMed + ts.slope * (pt.x - ts.xMed)));
    const medRes = median(residuals) ?? 0;
    const mad = median(residuals.map((r) => Math.abs(r - medRes))) ?? 0;
    if (1.4826 * mad > maxMadKg) continue;

    const sortedRes = [...residuals].sort((a, b) => a - b);
    const bandP90P10 = computeQuantile(sortedRes, 0.9) - computeQuantile(sortedRes, 0.1);
    if (bandP90P10 > maxBandP90P10Kg) continue;

    bestStretch = {
      anchorStartIso: first.dateIso,
      latestDateIso: latest.dateIso,
      durationDays,
      weighInsCount: slice.length,
      bandSpanKg: round2(bandSpanKg),
      bandSpanPctBw: round2((bandSpanKg / latestVal) * 100),
      weeklyRateKg: round2(weeklyRateKg),
      weeklyRatePctBw: round2((weeklyRateKg / latestVal) * 100),
      goalDirection,
      remainingToGoalKg,
    };
  }

  return bestStretch;
}
