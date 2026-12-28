import { describe, expect, it } from 'vitest';
import { computeWeightEmaSeries, detectWeightPlateau } from '../src/shared/body-metrics.js';

function addDays(baseIso: string, delta: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d! + delta));
  return dt.toISOString().slice(0, 10);
}

describe('detectWeightPlateau', () => {
  it('detecta una meseta EMA >= 14 días con >= 6 pesajes en objetivo de pérdida', () => {
    const start = '2026-11-01';
    const raw = Array.from({ length: 10 }, (_, i) => ({
      dateIso: addDays(start, i * 2), // 18 días
      weightKg: i % 2 === 0 ? 80.1 : 79.9,
    }));
    const ema = computeWeightEmaSeries(raw);
    const plateau = detectWeightPlateau({
      series: ema,
      todayIso: addDays(start, 20),
      goalWeightKg: 75,
    });

    expect(plateau).not.toBeNull();
    expect(plateau!.durationDays).toBeGreaterThanOrEqual(14);
    expect(plateau!.weighInsCount).toBeGreaterThanOrEqual(6);
    expect(plateau!.goalDirection).toBe('loss');
    expect(plateau!.bandSpanKg).toBeLessThanOrEqual(0.4);
  });

  it('no dispara meseta en mantenimiento (< 1 kg del objetivo)', () => {
    const start = '2026-11-01';
    const raw = Array.from({ length: 10 }, (_, i) => ({
      dateIso: addDays(start, i * 2),
      weightKg: 80.0,
    }));
    const ema = computeWeightEmaSeries(raw);
    const plateau = detectWeightPlateau({
      series: ema,
      todayIso: addDays(start, 19),
      goalWeightKg: 79.4,
    });
    expect(plateau).toBeNull();
  });

  it('no dispara meseta cuando el peso sí progresa hacia el objetivo', () => {
    const start = '2026-11-01';
    const raw = Array.from({ length: 10 }, (_, i) => ({
      dateIso: addDays(start, i * 2),
      weightKg: 80.0 - i * 0.2, // ~0.7 kg/sem de bajada
    }));
    const ema = computeWeightEmaSeries(raw);
    const plateau = detectWeightPlateau({
      series: ema,
      todayIso: addDays(start, 18),
      goalWeightKg: 75,
    });
    expect(plateau).toBeNull();
  });

  it('no dispara meseta si hay un hueco > 7 días entre pesajes o pocos pesajes', () => {
    const start = '2026-11-01';
    const sparse = [0, 2, 4, 14, 16, 18].map((d) => ({
      dateIso: addDays(start, d),
      weightKg: 80.0,
    }));
    const ema = computeWeightEmaSeries(sparse);
    expect(
      detectWeightPlateau({ series: ema, todayIso: addDays(start, 18), goalWeightKg: 75 })
    ).toBeNull();

    const tooFew = [0, 4, 8, 12, 16].map((d) => ({
      dateIso: addDays(start, d),
      weightKg: 80.0,
    }));
    expect(
      detectWeightPlateau({
        series: computeWeightEmaSeries(tooFew),
        todayIso: addDays(start, 16),
        goalWeightKg: 75,
      })
    ).toBeNull();
  });

  it('no dispara meseta si el último pesaje es antiguo (> 7 días)', () => {
    const start = '2026-11-01';
    const raw = Array.from({ length: 10 }, (_, i) => ({
      dateIso: addDays(start, i * 2),
      weightKg: 80.0,
    }));
    expect(
      detectWeightPlateau({
        series: computeWeightEmaSeries(raw),
        todayIso: addDays(start, 30),
        goalWeightKg: 75,
      })
    ).toBeNull();
  });
});
