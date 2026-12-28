import { describe, expect, it } from 'vitest';
import {
  CLIENT_TIME_ZONE,
  formatDateFromUnix,
  formatIsoDateInMadrid,
  parseClampedIntInput,
} from '../src/client/lib/format.js';
import { todayLocalIso } from '../src/client/lib/fitness-constants.js';
import { getTodayIso as getPeriodTodayIso } from '../src/client/components/health-coach/period-utils.js';
import { getTodayIso as getDateInputTodayIso } from '../src/client/components/DateInput.js';

describe('Auditoría L-FRONT (#108)', () => {
  it('AUD-100: unifica formateo y fechas actuales a Europe/Madrid (verano e invierno)', () => {
    expect(CLIENT_TIME_ZONE).toBe('Europe/Madrid');

    // Verano CEST (+02:00): 2026-07-15T22:30:00Z -> 2026-07-16 en Madrid
    const summerDate = new Date('2026-07-15T22:30:00Z');
    const summerUnix = Math.floor(summerDate.getTime() / 1000);
    expect(formatIsoDateInMadrid(summerDate)).toBe('2026-07-16');
    expect(formatDateFromUnix(summerUnix)).toBe('16/07/2026');
    expect(todayLocalIso(summerDate)).toBe('2026-07-16');
    expect(getPeriodTodayIso(summerDate)).toBe('2026-07-16');
    expect(getDateInputTodayIso(summerDate)).toBe('2026-07-16');

    // Invierno CET (+01:00): 2026-01-15T22:30:00Z -> 2026-01-15; 23:30:00Z -> 2026-01-16
    const winterSameDay = new Date('2026-01-15T22:30:00Z');
    const winterNextDay = new Date('2026-01-15T23:30:00Z');
    expect(formatIsoDateInMadrid(winterSameDay)).toBe('2026-01-15');
    expect(formatDateFromUnix(Math.floor(winterSameDay.getTime() / 1000))).toBe('15/01/2026');
    expect(formatIsoDateInMadrid(winterNextDay)).toBe('2026-01-16');
    expect(formatDateFromUnix(Math.floor(winterNextDay.getTime() / 1000))).toBe('16/01/2026');
    expect(todayLocalIso(winterNextDay)).toBe('2026-01-16');
    expect(getPeriodTodayIso(winterNextDay)).toBe('2026-01-16');
    expect(getDateInputTodayIso(winterNextDay)).toBe('2026-01-16');
  });

  it('AUD-103: parseClampedIntInput respeta fallback, límites min/max y redondeo', () => {
    expect(parseClampedIntInput('', 1, 20, 3)).toBe(3);
    expect(parseClampedIntInput('   ', 1, 20, 3)).toBe(3);
    expect(parseClampedIntInput('abc', 1, 20, 3)).toBe(3);
    expect(parseClampedIntInput('0', 1, 20, 3)).toBe(1);
    expect(parseClampedIntInput('-5', 1, 20, 3)).toBe(1);
    expect(parseClampedIntInput('999', 1, 20, 3)).toBe(20);
    expect(parseClampedIntInput('4.6', 1, 20, 3)).toBe(5);
  });
});
