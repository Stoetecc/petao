import { describe, expect, it } from 'vitest';
import {
  benjaminiHochberg,
  bootstrapMedianDiffCi95,
  circularBlockPermutationTest,
  effectiveSampleSize,
  mannWhitneyUTest,
  mulberry32,
  theilSenSlope,
} from '../src/server/services/analytics/stats-rigor.js';
import {
  computeUnifiedReadiness,
  computeUnifiedReadinessBreakdown,
  computeRobustBaselineStats,
  resolveUnifiedTrafficLight,
} from '../src/server/services/analytics/readiness.js';
import { computeWorkoutLoadScore } from '../src/server/services/analytics/correlations.js';

function generateAr1Series(n: number, phi: number, seed: number): number[] {
  const rng = mulberry32(seed);
  const out: number[] = [];
  let prev = 0;
  for (let i = 0; i < n; i += 1) {
    // Box-Muller
    const u1 = Math.max(1e-6, rng());
    const u2 = rng();
    const z = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
    const cur = phi * prev + z * Math.sqrt(Math.max(0.01, 1 - phi * phi));
    out.push(cur);
    prev = cur;
  }
  return out;
}

describe('Fase 3: stats-rigor, Readiness unificado y carga sin inflación por descanso', () => {
  it('mantiene falsos descubrimientos acotados bajo ruido AR(1) nulo (FDR <= 10%)', () => {
    const numPairs = 25;
    const pValues: number[] = [];
    for (let k = 0; k < numPairs; k += 1) {
      const x = generateAr1Series(60, 0.5, 1000 + k * 7);
      const y = generateAr1Series(60, 0.5, 5000 + k * 13);
      const res = circularBlockPermutationTest({ xs: x, ys: y, permutations: 250, seed: 42 + k });
      if (res.pValue !== null) pValues.push(res.pValue);
    }
    const bh = benjaminiHochberg(pValues, 0.1);
    const discoveries = bh.significant.filter(Boolean).length;
    expect(discoveries / Math.max(1, pValues.length)).toBeLessThanOrEqual(0.1);
  });

  it('calcula N_eff menor que N con autocorrelación positiva', () => {
    const correlated = generateAr1Series(60, 0.7, 99);
    const neff = effectiveSampleSize(correlated);
    expect(neff).toBeLessThan(60);
    expect(neff).toBeGreaterThanOrEqual(1);
  });

  it('detecta diferencia real con Mann-Whitney U e IC95% bootstrap', () => {
    const a = [62, 64, 65, 63, 66, 67, 64, 65, 68, 63, 66, 64];
    const b = [52, 54, 51, 55, 53, 50, 52, 54, 53, 51, 52, 55];
    const mw = mannWhitneyUTest(a, b);
    const ci = bootstrapMedianDiffCi95(a, b, 400, 7);
    expect(mw).not.toBeNull();
    expect(mw!.pValue).toBeLessThan(0.01);
    expect(ci).not.toBeNull();
    expect(ci!.ciLow).toBeGreaterThan(0);
  });

  it('usa Theil-Sen para no caer en retroceso por un único mal día puntual', () => {
    const pts = [
      { x: 0, y: 100 },
      { x: 1, y: 101 },
      { x: 2, y: 102 },
      { x: 3, y: 103 },
      { x: 4, y: 104 },
      { x: 5, y: 90 }, // mal día aislado
    ];
    const ts = theilSenSlope(pts);
    expect(ts).not.toBeNull();
    expect(ts!.slope).toBeGreaterThan(0);
  });

  it('unifica Readiness con eje autonómico único, baseline previa >=7 y vetos simétricos', () => {
    expect(computeRobustBaselineStats([50, 51, 52, 53, 54], 7)).toBeNull();
    const base = computeRobustBaselineStats([50, 52, 51, 53, 49, 51, 50, 52], 7);
    expect(base).not.toBeNull();

    const bd = computeUnifiedReadinessBreakdown({
      hrvZ: -1.5,
      rhrZ: 1.5,
      sleepDebt7dMin: 0,
    });
    // Eje único: no duplica -15 -15 = -30; se mantiene en -15
    expect(bd.autonomicAxisPts).toBeCloseTo(-15, 1);

    const coldVeto = computeUnifiedReadiness({
      hrvZ: 1.0,
      rhrZ: -1.0,
      sleepDebt7dMin: 0,
      skinTempDeltaC: -0.9,
    });
    expect(coldVeto.label).not.toBe('alta');

    const spo2Veto = computeUnifiedReadiness({
      hrvZ: 1.0,
      rhrZ: -1.0,
      sleepDebt7dMin: 0,
      spo2AvgPct: 92,
    });
    expect(spo2Veto.label).not.toBe('alta');

    expect(
      resolveUnifiedTrafficLight({ readiness: spo2Veto, biosensorAnomaly: true })
    ).toBe('red');
  });

  it('no infla la carga de fuerza por descansar más minutos', () => {
    const shortRest = computeWorkoutLoadScore(
      {
        durationMinutes: 40,
        sets: [
          { isCompleted: true, setType: 'normal', rir: 1 },
          { isCompleted: true, setType: 'normal', rir: 1 },
          { isCompleted: true, setType: 'normal', rir: 2 },
        ],
      },
      'strength'
    );
    const longRest = computeWorkoutLoadScore(
      {
        durationMinutes: 100,
        sets: [
          { isCompleted: true, setType: 'normal', rir: 1 },
          { isCompleted: true, setType: 'normal', rir: 1 },
          { isCompleted: true, setType: 'normal', rir: 2 },
        ],
      },
      'strength'
    );
    expect(shortRest).toBe(longRest);
  });
});
