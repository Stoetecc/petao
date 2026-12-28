import { describe, expect, it } from 'vitest';
import {
  daysDistanceIso,
  formatDateIsoInTz,
  formatLocalDateTimeIsoInTz,
  getHourInTz,
  getIsoWeekKey,
  getLocalHourMinuteInTz,
  getWeekdayMondayFirstInTz,
  shiftDateIso,
} from '../src/server/utils/time.js';

function utcSec(isoUtc: string): number {
  return Math.floor(new Date(isoUtc).getTime() / 1000);
}

describe('time utilities across Europe/Madrid DST transitions', () => {
  it('maneja el cambio de horario de primavera (2026-03-29: 02:00 CET -> 03:00 CEST)', () => {
    const beforeJump = utcSec('2026-03-29T00:59:59Z');
    const atJump = utcSec('2026-03-29T01:00:00Z');
    const lateNight = utcSec('2026-03-29T22:30:00Z');

    expect(formatLocalDateTimeIsoInTz(beforeJump, 'Europe/Madrid')).toBe('2026-03-29T01:59:59');
    expect(getHourInTz(beforeJump, 'Europe/Madrid')).toBe(1);
    expect(formatDateIsoInTz(beforeJump, 'Europe/Madrid')).toBe('2026-03-29');

    expect(formatLocalDateTimeIsoInTz(atJump, 'Europe/Madrid')).toBe('2026-03-29T03:00:00');
    expect(getHourInTz(atJump, 'Europe/Madrid')).toBe(3);
    expect(formatDateIsoInTz(atJump, 'Europe/Madrid')).toBe('2026-03-29');

    // En horario de verano (+02:00), 22:30Z ya es medianoche y media del día 30 en Madrid
    expect(formatLocalDateTimeIsoInTz(lateNight, 'Europe/Madrid')).toBe('2026-03-30T00:30:00');
    expect(formatDateIsoInTz(lateNight, 'Europe/Madrid')).toBe('2026-03-30');
    expect(getHourInTz(lateNight, 'Europe/Madrid')).toBe(0);
    expect(getWeekdayMondayFirstInTz(lateNight, 'Europe/Madrid')).toBe(0); // Lunes
  });

  it('maneja el cambio de horario de otoño (2026-10-25: 03:00 CEST -> 02:00 CET)', () => {
    const first0230 = utcSec('2026-10-25T00:30:00Z');
    const repeated0230 = utcSec('2026-10-25T01:30:00Z');
    const afterJump = utcSec('2026-10-25T02:30:00Z');
    const nightBoundary = utcSec('2026-10-25T23:30:00Z');

    expect(formatLocalDateTimeIsoInTz(first0230, 'Europe/Madrid')).toBe('2026-10-25T02:30:00');
    expect(getHourInTz(first0230, 'Europe/Madrid')).toBe(2);

    expect(formatLocalDateTimeIsoInTz(repeated0230, 'Europe/Madrid')).toBe('2026-10-25T02:30:00');
    expect(getHourInTz(repeated0230, 'Europe/Madrid')).toBe(2);

    expect(formatLocalDateTimeIsoInTz(afterJump, 'Europe/Madrid')).toBe('2026-10-25T03:30:00');
    expect(getHourInTz(afterJump, 'Europe/Madrid')).toBe(3);

    // En horario estándar (+01:00), 23:30Z es 00:30 del 26 de octubre en Madrid
    expect(formatLocalDateTimeIsoInTz(nightBoundary, 'Europe/Madrid')).toBe('2026-10-26T00:30:00');
    expect(formatDateIsoInTz(nightBoundary, 'Europe/Madrid')).toBe('2026-10-26');
    expect(getHourInTz(nightBoundary, 'Europe/Madrid')).toBe(0);

    const hm = getLocalHourMinuteInTz(new Date(nightBoundary * 1000), 'Europe/Madrid');
    expect(hm).toEqual({ iso: '2026-10-26', hour: 0, minute: 30, hhmm: '00:30' });
  });

  it('calcula distancias, desplazamientos de días y semanas ISO con precisión calendario', () => {
    expect(daysDistanceIso('2026-03-28', '2026-03-30')).toBe(2);
    expect(daysDistanceIso('2026-03-30', '2026-03-28')).toBe(2);
    expect(daysDistanceIso('2026-10-24', '2026-10-26')).toBe(2);
    expect(daysDistanceIso('2026-10-25', '2026-10-25')).toBe(0);

    expect(shiftDateIso('2024-02-28', 1)).toBe('2024-02-29');
    expect(shiftDateIso('2024-02-29', 1)).toBe('2024-03-01');
    expect(shiftDateIso('2026-12-31', 1)).toBe('2027-01-01');
    expect(shiftDateIso('2026-03-01', -1)).toBe('2026-02-28');

    expect(getIsoWeekKey('2026-03-29')).toBe('2026-W13');
    expect(getIsoWeekKey('2026-03-30')).toBe('2026-W14');
  });
});
