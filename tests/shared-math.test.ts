import { describe, expect, it } from 'vitest';
import { clamp, mean, median, round1, round2, safeJsonParse } from '../src/shared/math.js';

describe('shared/math helpers', () => {
  it('redondea a 1 y 2 decimales de forma determinista', () => {
    expect(round1(12.34)).toBe(12.3);
    expect(round1(12.35)).toBe(12.4);
    expect(round2(12.345)).toBe(12.35);
    expect(round2(-1.234)).toBe(-1.23);
  });

  it('acota valores dentro del rango [min, max]', () => {
    expect(clamp(5, 0, 10)).toBe(5);
    expect(clamp(-3, 0, 10)).toBe(0);
    expect(clamp(15, 0, 10)).toBe(10);
  });

  it('calcula media y mediana sin mutar el array original', () => {
    expect(mean([])).toBeNull();
    expect(median([])).toBeNull();

    const input = [9, 1, 5, 3];
    expect(mean(input)).toBe(4.5);
    expect(median(input)).toBe(4);
    expect(input).toEqual([9, 1, 5, 3]);
    expect(median([10, 2, 8])).toBe(8);
  });

  it('parsea JSON de forma segura devolviendo el fallback ante entrada vacía o inválida', () => {
    expect(safeJsonParse('{"ok":true}', { ok: false })).toEqual({ ok: true });
    expect(safeJsonParse(null, [1, 2])).toEqual([1, 2]);
    expect(safeJsonParse(undefined, 'default')).toBe('default');
    expect(safeJsonParse('{malformed', { a: 1 })).toEqual({ a: 1 });
  });
});
