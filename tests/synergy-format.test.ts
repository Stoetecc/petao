import { describe, expect, it } from 'vitest';
import {
  buildClockAxisTicks,
  formatClockFromShiftedMinutes,
  formatCorrelationMetricTick,
  formatCorrelationMetricValue,
  getCorrelationMetricLabel,
} from '../src/client/lib/synergy-format.js';

describe('synergy-format helpers', () => {
  it('formats shifted bedtime minutes as HH:MM', () => {
    expect(formatClockFromShiftedMinutes(1632)).toBe('03:12');
    expect(formatClockFromShiftedMinutes(1400)).toBe('23:20');
    expect(formatClockFromShiftedMinutes(1440)).toBe('00:00');
    expect(formatClockFromShiftedMinutes(2200)).toBe('12:40');
    expect(formatClockFromShiftedMinutes(0)).toBe('00:00');
    expect(formatClockFromShiftedMinutes(-60)).toBe('23:00');
    expect(formatClockFromShiftedMinutes(Number.NaN)).toBe('—');
  });

  it('builds hourly/multi-hour clock axis ticks covering bedtime ranges', () => {
    const typical = buildClockAxisTicks([1400, 1632, 1750]);
    expect(typical.length).toBeGreaterThanOrEqual(2);
    expect(typical[0]).toBeLessThanOrEqual(1400);
    expect(typical[typical.length - 1]).toBeGreaterThanOrEqual(1750);
    for (const tick of typical) {
      expect(tick % 60).toBe(0);
    }

    const wide = buildClockAxisTicks([1170, 2200]);
    expect(wide.length).toBeGreaterThanOrEqual(2);
    expect(wide[0]).toBeLessThanOrEqual(1170);
    expect(wide[wide.length - 1]).toBeGreaterThanOrEqual(2200);
    for (const tick of wide) {
      expect(tick % 60).toBe(0);
    }

    expect(buildClockAxisTicks([1500])).toEqual([1440, 1500, 1560]);
    expect(buildClockAxisTicks([])).toEqual([]);
  });

  it('formats correlation labels, axis ticks, and tooltip values across metrics', () => {
    expect(getCorrelationMetricLabel('sleepStartAt')).toBe('Hora de acostarse');
    expect(formatCorrelationMetricTick('sleepStartAt', 1632)).toBe('03:12');
    expect(formatCorrelationMetricValue('sleepStartAt', 1632)).toBe('03:12');

    expect(getCorrelationMetricLabel('hrvMs')).toBe('HRV');
    expect(formatCorrelationMetricTick('hrvMs', 85.1)).toBe('85');
    expect(formatCorrelationMetricValue('hrvMs', 85.1)).toBe('85.1 ms');

    expect(getCorrelationMetricLabel('sleepMinutes')).toBe('Duración de sueño');
    expect(formatCorrelationMetricTick('sleepMinutes', 450)).toBe('7.5h');
    expect(formatCorrelationMetricValue('sleepMinutes', 450)).toBe('7h 30m');
    expect(formatCorrelationMetricValue('sleepMinutes', 480)).toBe('8h');
    expect(formatCorrelationMetricValue('sleepMinutes', 45)).toBe('45m');

    expect(getCorrelationMetricLabel('preSleepCalmShare')).toBe('Proporción calma');
    expect(formatCorrelationMetricTick('preSleepCalmShare', 0.65)).toBe('65%');
    expect(formatCorrelationMetricValue('preSleepCalmShare', 0.65)).toBe('65%');

    expect(getCorrelationMetricLabel('perceivedEnergy')).toBe('Energía percibida');
    expect(formatCorrelationMetricTick('perceivedEnergy', 4)).toBe('4');
    expect(formatCorrelationMetricValue('perceivedEnergy', 4)).toBe('4/5');

    expect(getCorrelationMetricLabel('steps')).toBe('Pasos');
    expect(formatCorrelationMetricTick('steps', 8500)).toBe('8.5k');
    expect(formatCorrelationMetricTick('steps', 900)).toBe('900');
    expect(formatCorrelationMetricValue('steps', 8500)).toContain('pasos');

    expect(getCorrelationMetricLabel('unknownMetric')).toBe('unknownMetric');
    expect(formatCorrelationMetricTick('unknownMetric', 42)).toBe('42');
    expect(formatCorrelationMetricValue('unknownMetric', 42)).toBe('42');
  });
});
