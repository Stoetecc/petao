/**
 * Utilidades de inferencia estadística rigurosa para series temporales N=1.
 * Todas las simulaciones usan PRNG determinista con semilla fija para reproducibilidad.
 */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function round4(n: number): number {
  return Math.round(n * 10000) / 10000;
}

function medianOfSorted(sorted: ReadonlyArray<number>): number {
  const n = sorted.length;
  if (n === 0) return 0;
  const mid = Math.floor(n / 2);
  return n % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

export function medianOf(values: ReadonlyArray<number>): number | null {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length === 0) return null;
  const sorted = finite.sort((a, b) => a - b);
  return medianOfSorted(sorted);
}

/**
 * Autocorrelación muestral de orden 1 (lag-1).
 */
export function lag1Autocorrelation(values: ReadonlyArray<number>): number {
  const finite = values.filter((v) => Number.isFinite(v));
  const n = finite.length;
  if (n < 6) return 0;
  const mean = finite.reduce((acc, v) => acc + v, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i += 1) {
    const d = finite[i]! - mean;
    den += d * d;
    if (i > 0) {
      num += d * (finite[i - 1]! - mean);
    }
  }
  if (!Number.isFinite(den) || den <= 1e-12) return 0;
  const rho = num / den;
  return Number.isFinite(rho) ? Math.max(-0.95, Math.min(0.95, rho)) : 0;
}

/**
 * Tamaño muestral efectivo ajustado por autocorrelación AR(1):
 *   N_eff = N * (1 - rho1) / (1 + rho1)
 */
export function effectiveSampleSize(values: ReadonlyArray<number>): number {
  const n = values.length;
  if (n <= 1) return n;
  const r1 = Math.max(0, lag1Autocorrelation(values));
  const raw = n * ((1 - r1) / (1 + r1));
  return Math.max(1, Math.min(n, raw));
}

/**
 * Tamaño muestral efectivo conjunto (Bartlett/Quenouille) para la correlación entre dos series AR(1):
 *   N_eff = N * (1 - r1_x * r1_y) / (1 + r1_x * r1_y)
 */
export function effectiveCorrelationSampleSize(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number>
): number {
  const n = Math.min(xs.length, ys.length);
  if (n <= 1) return n;
  const rx = Math.max(0, lag1Autocorrelation(xs));
  const ry = Math.max(0, lag1Autocorrelation(ys));
  const prod = Math.min(0.95, rx * ry);
  const raw = n * ((1 - prod) / (1 + prod));
  return Math.max(1, Math.min(n, raw));
}

function assignAverageRanks(values: ReadonlyArray<number>): number[] {
  const indexed = values.map((v, i) => ({ v, i })).sort((a, b) => a.v - b.v);
  const ranks = new Array<number>(values.length);
  let i = 0;
  while (i < indexed.length) {
    let j = i;
    while (j + 1 < indexed.length && indexed[j + 1]!.v === indexed[i]!.v) {
      j += 1;
    }
    const avgRank = (i + j) / 2 + 1;
    for (let k = i; k <= j; k += 1) {
      ranks[indexed[k]!.i] = avgRank;
    }
    i = j + 1;
  }
  return ranks;
}

export function fastSpearmanRho(xs: ReadonlyArray<number>, ys: ReadonlyArray<number>): number | null {
  const n = xs.length;
  if (n !== ys.length || n < 5) return null;
  const rx = assignAverageRanks(xs);
  const ry = assignAverageRanks(ys);
  const mx = (n + 1) / 2;
  let num = 0;
  let dx2 = 0;
  let dy2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = rx[i]! - mx;
    const dy = ry[i]! - mx;
    num += dx * dy;
    dx2 += dx * dx;
    dy2 += dy * dy;
  }
  const den = Math.sqrt(dx2 * dy2);
  if (den <= 1e-12) return null;
  return num / den;
}

/**
 * Test de permutación por bloques circulares (Circular Block Permutation) sobre el
 * máximo |rho| entre lags candidatos. Corrige simultáneamente autocorrelación temporal
 * y sesgo de lag shopping.
 */
export function circularBlockPermutationTest(params: {
  xs: ReadonlyArray<number>;
  ys: ReadonlyArray<number>;
  blockSize?: number;
  permutations?: number;
  seed?: number;
}): { observedRho: number | null; pValue: number | null } {
  const { xs, ys, permutations = 500, seed = 42 } = params;
  const n = xs.length;
  if (n !== ys.length || n < 14) {
    return { observedRho: null, pValue: null };
  }
  const observed = fastSpearmanRho(xs, ys);
  if (observed === null) {
    return { observedRho: null, pValue: null };
  }
  const absObs = Math.abs(observed);
  const blockSize = Math.max(2, Math.min(7, params.blockSize ?? Math.round(Math.pow(n, 1 / 3))));
  const rng = mulberry32(seed);
  const numBlocks = Math.ceil(n / blockSize);
  const permutedY = new Array<number>(n);

  // Precalcular rangos centrados de xs y su norma fuera del bucle
  const rx = assignAverageRanks(xs);
  const mx = (n + 1) / 2;
  const dxArr = new Array<number>(n);
  let dx2 = 0;
  for (let i = 0; i < n; i += 1) {
    const dx = rx[i]! - mx;
    dxArr[i] = dx;
    dx2 += dx * dx;
  }
  if (dx2 <= 1e-12) return { observedRho: round4(observed), pValue: 1 };

  let exceed = 0;
  for (let p = 0; p < permutations; p += 1) {
    let cursor = 0;
    for (let b = 0; b < numBlocks && cursor < n; b += 1) {
      const start = Math.floor(rng() * n);
      for (let k = 0; k < blockSize && cursor < n; k += 1) {
        permutedY[cursor] = ys[(start + k) % n]!;
        cursor += 1;
      }
    }
    const ry = assignAverageRanks(permutedY);
    let num = 0;
    let dy2 = 0;
    for (let i = 0; i < n; i += 1) {
      const dy = ry[i]! - mx;
      num += dxArr[i]! * dy;
      dy2 += dy * dy;
    }
    const den = Math.sqrt(dx2 * dy2);
    const r = den > 1e-12 ? num / den : null;
    if (r !== null && Math.abs(r) >= absObs - 1e-12) {
      exceed += 1;
    }
  }

  return {
    observedRho: round4(observed),
    pValue: round4((exceed + 1) / (permutations + 1)),
  };
}

/**
 * Corrección Benjamini-Hochberg para controlar la tasa de falsos descubrimientos (FDR).
 */
export function benjaminiHochberg(
  pValues: ReadonlyArray<number>,
  q = 0.1
): { adjustedPValues: number[]; significant: boolean[] } {
  const m = pValues.length;
  if (m === 0) return { adjustedPValues: [], significant: [] };

  const order = pValues.map((p, idx) => ({ p: Math.max(0, Math.min(1, p)), idx })).sort((a, b) => a.p - b.p);
  const adjusted = new Array<number>(m);
  let minSoFar = 1;
  for (let i = m - 1; i >= 0; i -= 1) {
    const rank = i + 1;
    const rawAdj = (order[i]!.p * m) / rank;
    minSoFar = Math.min(minSoFar, rawAdj);
    adjusted[order[i]!.idx] = round4(Math.min(1, minSoFar));
  }

  const significant = adjusted.map((adjP) => adjP <= q);
  return { adjustedPValues: adjusted, significant };
}

/**
 * Aproximación normal bilateral de la función de distribución acumulada (erf Abramowitz-Stegun).
 */
export function normalCdf(z: number): number {
  const sign = z < 0 ? -1 : 1;
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const erf = 1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return 0.5 * (1 + sign * erf);
}

function mannWhitneyCore(
  groupA: ReadonlyArray<number>,
  groupB: ReadonlyArray<number>
): { u: number; u1: number; mu: number; variance: number } | null {
  const n1 = groupA.length;
  const n2 = groupB.length;
  if (n1 < 3 || n2 < 3) return null;

  const combined = [...groupA, ...groupB];
  const ranks = assignAverageRanks(combined);
  let r1 = 0;
  for (let i = 0; i < n1; i += 1) {
    r1 += ranks[i]!;
  }
  const u1 = r1 - (n1 * (n1 + 1)) / 2;
  const u2 = n1 * n2 - u1;
  const u = Math.min(u1, u2);
  const mu = (n1 * n2) / 2;

  // Corrección de empates en la varianza
  const sorted = [...combined].sort((a, b) => a - b);
  const n = n1 + n2;
  let tieSum = 0;
  let i = 0;
  while (i < sorted.length) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[i]) {
      j += 1;
    }
    const t = j - i + 1;
    if (t > 1) tieSum += t * t * t - t;
    i = j + 1;
  }
  const variance = ((n1 * n2) / 12) * (n + 1 - tieSum / (n * (n - 1)));
  return { u, u1, mu, variance };
}

/**
 * Test no paramétrico bilateral de Mann-Whitney U con corrección de empates y p-valor asintótico.
 */
export function mannWhitneyUTest(
  groupA: ReadonlyArray<number>,
  groupB: ReadonlyArray<number>
): { u: number; z: number; pValue: number } | null {
  const core = mannWhitneyCore(groupA, groupB);
  if (!core) return null;
  if (core.variance <= 1e-12) return { u: core.u, z: 0, pValue: 1 };

  const sd = Math.sqrt(core.variance);
  const diffAbs = Math.max(0, Math.abs(core.u1 - core.mu) - 0.5); // corrección de continuidad
  const zSigned = (core.u1 >= core.mu ? 1 : -1) * (diffAbs / sd);
  const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(zSigned)))));
  return { u: core.u, z: round4(zSigned), pValue: round4(pValue) };
}

/**
 * Test bilateral de Mann-Whitney U ajustado por tamaño muestral efectivo (VIF AR(1))
 * cuando se aporta la serie temporal completa ordenada del outcome.
 */
export function mannWhitneyUNeffTest(
  groupA: ReadonlyArray<number>,
  groupB: ReadonlyArray<number>,
  fullOrderedSeries?: ReadonlyArray<number>
): { u: number; z: number; pValue: number; nEffRatio: number } | null {
  const core = mannWhitneyCore(groupA, groupB);
  if (!core) return null;

  const rho1 =
    fullOrderedSeries && fullOrderedSeries.length >= 6
      ? Math.max(0, Math.min(0.75, lag1Autocorrelation(fullOrderedSeries)))
      : 0;
  const vif = (1 + rho1) / (1 - rho1);
  const nEffRatio = Math.round((1 / vif) * 1000) / 1000;

  if (core.variance <= 1e-12) return { u: core.u, z: 0, pValue: 1, nEffRatio };

  const effectiveVariance = core.variance * vif;
  const sd = Math.sqrt(effectiveVariance);
  const diffAbs = Math.max(0, Math.abs(core.u1 - core.mu) - 0.5); // corrección de continuidad
  const zSigned = (core.u1 >= core.mu ? 1 : -1) * (diffAbs / sd);
  const pValue = Math.max(0, Math.min(1, 2 * (1 - normalCdf(Math.abs(zSigned)))));
  return { u: core.u, z: round4(zSigned), pValue: round4(pValue), nEffRatio };
}

/**
 * Intervalo de confianza 95% bootstrap determinista para la diferencia de medianas (A - B).
 */
export function bootstrapMedianDiffCi95(
  groupA: ReadonlyArray<number>,
  groupB: ReadonlyArray<number>,
  iterations = 600,
  seed = 1337
): { diff: number; ciLow: number; ciHigh: number } | null {
  if (groupA.length < 3 || groupB.length < 3) return null;
  const medA = medianOf(groupA)!;
  const medB = medianOf(groupB)!;
  const rng = mulberry32(seed);
  const sampleA = new Array<number>(groupA.length);
  const sampleB = new Array<number>(groupB.length);
  const diffs = new Array<number>(iterations);

  for (let it = 0; it < iterations; it += 1) {
    for (let i = 0; i < groupA.length; i += 1) {
      sampleA[i] = groupA[Math.floor(rng() * groupA.length)]!;
    }
    for (let j = 0; j < groupB.length; j += 1) {
      sampleB[j] = groupB[Math.floor(rng() * groupB.length)]!;
    }
    sampleA.sort((a, b) => a - b);
    sampleB.sort((a, b) => a - b);
    diffs[it] = medianOfSorted(sampleA) - medianOfSorted(sampleB);
  }
  diffs.sort((a, b) => a - b);
  const lowIdx = Math.max(0, Math.floor(iterations * 0.025));
  const highIdx = Math.min(iterations - 1, Math.floor(iterations * 0.975));

  return {
    diff: round4(medA - medB),
    ciLow: round4(diffs[lowIdx]!),
    ciHigh: round4(diffs[highIdx]!),
  };
}

/**
 * Estimador robusto de pendiente de Theil-Sen (mediana de todas las pendientes entre pares).
 * Solo es robusto frente a un valor atípico en el extremo final a partir de n >= 5 puntos.
 */
export function theilSenSlope(points: ReadonlyArray<{ x: number; y: number }>): {
  slope: number;
  estimatedDelta: number;
} | null {
  const n = points.length;
  if (n < 2) return null;
  const slopes: number[] = [];
  for (let i = 0; i < n; i += 1) {
    for (let j = i + 1; j < n; j += 1) {
      const dx = points[j]!.x - points[i]!.x;
      if (Math.abs(dx) < 1e-9) continue;
      slopes.push((points[j]!.y - points[i]!.y) / dx);
    }
  }
  if (slopes.length === 0) return null;
  slopes.sort((a, b) => a - b);
  const slope = medianOfSorted(slopes);
  let minX = points[0]!.x;
  let maxX = points[0]!.x;
  for (let i = 1; i < n; i += 1) {
    const x = points[i]!.x;
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
  }
  const spanX = maxX - minX;
  return {
    slope: round4(slope),
    estimatedDelta: round4(slope * spanX),
  };
}

/**
 * Tamaño del efecto no paramétrico Cliff's delta entre dos muestras (valsA - valsB).
 * Rango: [-1, 1].
 */
export function computeCliffsDelta(
  valsA: ReadonlyArray<number>,
  valsB: ReadonlyArray<number>
): number | null {
  if (valsA.length === 0 || valsB.length === 0) return null;
  let greater = 0;
  let less = 0;
  for (const a of valsA) {
    for (const b of valsB) {
      if (a > b) greater += 1;
      else if (a < b) less += 1;
    }
  }
  return Math.round(((greater - less) / (valsA.length * valsB.length)) * 100) / 100;
}
