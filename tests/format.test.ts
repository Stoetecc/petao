import { describe, expect, it } from 'vitest';
import {
  autoFormatDateInput,
  formatDateIso,
  parseDisplayDateToIso,
} from '../src/client/lib/format.js';

describe('Client date formatting & dd/mm/yyyy parsing', () => {
  it('formats YYYY-MM-DD, ISO timestamps, YYYY-MM, and keeps YYYY unchanged', () => {
    expect(formatDateIso('2026-12-02')).toBe('02/12/2026');
    expect(formatDateIso('2026-01-05T14:30:00Z')).toBe('05/01/2026');
    expect(formatDateIso('2026-04')).toBe('04/2026');
    expect(formatDateIso('2018')).toBe('2018');
  });

  it('parses valid dd/mm/yyyy dates and rejects impossible or out-of-range dates', () => {
    expect(parseDisplayDateToIso('02/12/2026')).toBe('2026-12-02');
    expect(parseDisplayDateToIso('2/5/2024')).toBe('2024-05-02');
    expect(parseDisplayDateToIso('05-01-2026')).toBe('2026-01-05');
    expect(parseDisplayDateToIso('05.01.2026')).toBe('2026-01-05');

    // Leap year valid vs non-leap invalid
    expect(parseDisplayDateToIso('29/02/2024')).toBe('2024-02-29');
    expect(parseDisplayDateToIso('29/02/2025')).toBeNull();

    // Impossible calendar dates, out-of-range years, empty strings
    expect(parseDisplayDateToIso('31/04/2026')).toBeNull();
    expect(parseDisplayDateToIso('10/13/2026')).toBeNull();
    expect(parseDisplayDateToIso('01/01/1800')).toBeNull();
    expect(parseDisplayDateToIso('01/01/2150')).toBeNull();
    expect(parseDisplayDateToIso('')).toBeNull();
    expect(parseDisplayDateToIso('   ')).toBeNull();
  });

  it('auto-formats typing, deleting, 8-digit paste, and ISO YYYY-MM-DD paste', () => {
    // Progressive typing adds slashes
    expect(autoFormatDateInput('0', '02')).toBe('02/');
    expect(autoFormatDateInput('02/1', '02/12')).toBe('02/12/');

    // Deleting does not re-insert trailing slash
    expect(autoFormatDateInput('02/', '02')).toBe('02');
    expect(autoFormatDateInput('02/12/', '02/12')).toBe('02/12');

    // Pasting 8 digits or ISO YYYY-MM-DD
    expect(autoFormatDateInput('', '02122026')).toBe('02/12/2026');
    expect(autoFormatDateInput('', '2026-12-02')).toBe('02/12/2026');
  });
});
