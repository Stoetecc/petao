import { afterEach, describe, expect, it } from 'vitest';
import {
  autoFormatDateInput,
  formatDateFromUnix,
  formatDateIso,
  formatNumber,
  formatRelativeTime,
  formatShortWeekday,
  formatTimeDisplay,
  parseDisplayDateToIso,
} from '../src/client/lib/format.js';
import { resetUiPrefsForTests } from '../src/client/i18n/index.js';

afterEach(() => {
  resetUiPrefsForTests();
});

describe('format helpers with independent regional prefs', () => {
  it('formatea y parsea fechas en dd/mm/yyyy y mm/dd/yyyy de forma independiente', () => {
    expect(formatDateIso('2026-12-24', 'dd/mm/yyyy')).toBe('24/12/2026');
    expect(formatDateIso('2026-12-24', 'mm/dd/yyyy')).toBe('12/24/2026');

    expect(parseDisplayDateToIso('24/12/2026', 'dd/mm/yyyy')).toBe('2026-12-24');
    expect(parseDisplayDateToIso('12/24/2026', 'mm/dd/yyyy')).toBe('2026-12-24');
    expect(parseDisplayDateToIso('24/12/2026', 'mm/dd/yyyy')).toBeNull();
    expect(parseDisplayDateToIso('2026-12-24', 'mm/dd/yyyy')).toBe('2026-12-24');

    expect(autoFormatDateInput('', '2026-12-24', 'dd/mm/yyyy')).toBe('24/12/2026');
    expect(autoFormatDateInput('', '2026-12-24', 'mm/dd/yyyy')).toBe('12/24/2026');

    // 2026-12-24T12:00:00Z
    const ts = Math.floor(Date.UTC(2026, 11, 24, 12, 0, 0) / 1000);
    expect(formatDateFromUnix(ts, 'dd/mm/yyyy')).toBe('24/12/2026');
    expect(formatDateFromUnix(ts, 'mm/dd/yyyy')).toBe('12/24/2026');
  });

  it('formatea horas en 24h y 12h AM/PM correctamente', () => {
    expect(formatTimeDisplay('00:05', '24h')).toBe('00:05');
    expect(formatTimeDisplay('00:05', '12h')).toBe('12:05 AM');
    expect(formatTimeDisplay('09:30', '12h')).toBe('9:30 AM');
    expect(formatTimeDisplay('12:00', '12h')).toBe('12:00 PM');
    expect(formatTimeDisplay('21:30', '24h')).toBe('21:30');
    expect(formatTimeDisplay('21:30', '12h')).toBe('9:30 PM');
    expect(formatTimeDisplay('2026-12-24T21:45:00', '12h')).toBe('9:45 PM');
    expect(formatTimeDisplay(null, '12h')).toBe('—');
  });

  it('formatea números, tiempos relativos y días cortos por idioma', () => {
    expect(formatNumber(12500.5, undefined, 'en')).toBe('12,500.5');
    expect(formatNumber(1250.5, undefined, 'es')).toBe('1250,5');
    expect(formatNumber(12500.5, { minimumFractionDigits: 1, maximumFractionDigits: 1 }, 'es')).toBe(
      '12.500,5'
    );

    const nowSec = Math.floor(Date.now() / 1000);
    expect(formatRelativeTime(nowSec - 10, 'es')).toBe('ahora mismo');
    expect(formatRelativeTime(nowSec - 300, 'es')).toBe('hace 5m');

    expect(formatShortWeekday('2026-12-22', 'en')).toBe('Tu');
    expect(formatShortWeekday('2026-12-24', 'en')).toBe('Th');
  });
});
