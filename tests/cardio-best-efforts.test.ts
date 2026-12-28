import { describe, expect, it } from 'vitest';
import type { WorkoutTelemetryPointDTO } from '../src/shared/types.js';
import { computeBestEffortsFromSeries } from '../src/server/utils/workout-telemetry.js';

function makeRunSeries(params: {
  totalMeters: number;
  stepMeters: number;
  basePaceSecPerKm: number;
  fastStartM?: number;
  fastEndM?: number;
  fastPaceSecPerKm?: number;
}): WorkoutTelemetryPointDTO[] {
  const out: WorkoutTelemetryPointDTO[] = [];
  let t = 0;
  let d = 0;
  while (d <= params.totalMeters) {
    const inFast =
      params.fastStartM !== undefined &&
      params.fastEndM !== undefined &&
      d > params.fastStartM &&
      d <= params.fastEndM;
    const pace = inFast ? params.fastPaceSecPerKm! : params.basePaceSecPerKm;
    out.push({
      tSec: t,
      distMeters: d,
      lat: null,
      lon: null,
      altMeters: null,
      hrBpm: inFast ? 172 : 148,
      paceSecPerKm: pace,
      cadenceSpm: 170,
    });
    d += params.stepMeters;
    t += (params.stepMeters / 1000) * pace;
  }
  return out;
}

describe('computeBestEffortsFromSeries', () => {
  it('detecta el mejor 1 km y 400 m dentro de una tirada larga de ritmo variable', () => {
    const series = makeRunSeries({
      totalMeters: 5200,
      stepMeters: 50,
      basePaceSecPerKm: 360, // 6:00/km
      fastStartM: 2000,
      fastEndM: 3200,
      fastPaceSecPerKm: 270, // 4:30/km
    });

    const efforts = computeBestEffortsFromSeries(series);
    expect(efforts['400m']).toBeDefined();
    expect(efforts['1k']).toBeDefined();
    expect(efforts['3k']).toBeDefined();
    expect(efforts['5k']).toBeDefined();
    expect(efforts['10k']).toBeUndefined();

    expect(efforts['1k']!.durationSec).toBeGreaterThanOrEqual(268);
    expect(efforts['1k']!.durationSec).toBeLessThanOrEqual(272);
    expect(efforts['1k']!.paceSecPerKm).toBeCloseTo(270, -1);
    expect(efforts['1k']!.avgHrBpm).toBeGreaterThanOrEqual(165);
  });

  it('descarta saltos GPS imposibles (> 8,5 m/s) para no crear récords falsos', () => {
    const series: WorkoutTelemetryPointDTO[] = [
      { tSec: 0, distMeters: 0, lat: null, lon: null, altMeters: null, hrBpm: 140, paceSecPerKm: null, cadenceSpm: null },
      { tSec: 10, distMeters: 500, lat: null, lon: null, altMeters: null, hrBpm: 142, paceSecPerKm: null, cadenceSpm: null }, // 50 m/s glitch
      { tSec: 110, distMeters: 900, lat: null, lon: null, altMeters: null, hrBpm: 145, paceSecPerKm: null, cadenceSpm: null }, // 4 m/s normal
      { tSec: 210, distMeters: 1300, lat: null, lon: null, altMeters: null, hrBpm: 147, paceSecPerKm: null, cadenceSpm: null },
    ];
    const efforts = computeBestEffortsFromSeries(series);
    expect(efforts['400m']).toBeDefined();
    expect(efforts['400m']!.durationSec).toBe(100);
    expect(efforts['1k']).toBeUndefined();
  });
});
