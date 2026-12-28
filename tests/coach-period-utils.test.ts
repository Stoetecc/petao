import { describe, expect, it } from 'vitest';
import {
  buildMonthCalendarWeeks,
  formatCompactSteps,
  getDefaultAnchorForPeriod,
  getMondayOfWeek,
  getRangeStartForAnchor,
  getReadinessTone,
  getSleepTone,
  getStepsTone,
  getStrengthLoadTone,
  stepAnchorByPeriod,
} from '../src/client/components/health-coach/period-utils.js';

describe('coach period-utils', () => {
  it('calcula el lunes de la semana ISO para lunes, miércoles, domingo y cruce de año', () => {
    expect(getMondayOfWeek('2026-11-02')).toBe('2026-11-02'); // lunes
    expect(getMondayOfWeek('2026-11-04')).toBe('2026-11-02'); // miércoles
    expect(getMondayOfWeek('2026-11-08')).toBe('2026-11-02'); // domingo
    expect(getMondayOfWeek('2026-01-01')).toBe('2025-12-29'); // jueves que cruza a 2025
    expect(getMondayOfWeek('2026-12-01')).toBe('2026-11-30'); // martes que cruza a noviembre
  });

  it('deriva rangeStart manteniendo la misma fecha ancla entre día, semana y mes', () => {
    const anchor = '2026-11-05';
    expect(getRangeStartForAnchor('day', anchor)).toBe('2026-11-05');
    expect(getRangeStartForAnchor('week', anchor)).toBe('2026-11-02');
    expect(getRangeStartForAnchor('month', anchor)).toBe('2026-11-01');
  });

  it('desplaza la fecha ancla por día, semana y mes con clamp al fin de mes y cruce de año', () => {
    expect(stepAnchorByPeriod('day', '2026-11-05', -1)).toBe('2026-11-04');
    expect(stepAnchorByPeriod('day', '2026-11-05', 1)).toBe('2026-11-06');

    expect(stepAnchorByPeriod('week', '2026-11-05', -1)).toBe('2026-10-29');
    expect(stepAnchorByPeriod('week', '2026-11-05', 1)).toBe('2026-11-12');

    // Clamp 31 de enero -> 28 de febrero (2026 no es bisiesto) y 29 en bisiesto (2024)
    expect(stepAnchorByPeriod('month', '2026-01-31', 1)).toBe('2026-02-28');
    expect(stepAnchorByPeriod('month', '2024-01-31', 1)).toBe('2024-02-29');

    // Cruce de año
    expect(stepAnchorByPeriod('month', '2026-01-15', -1)).toBe('2025-12-15');
    expect(stepAnchorByPeriod('month', '2025-12-15', 1)).toBe('2026-01-15');
  });

  it('calcula el ancla por defecto (hoy en diario, último periodo cerrado en semana y mes)', () => {
    // 2026-12-11 es viernes (lunes de esa semana: 2026-12-07)
    const today = '2026-12-11';
    expect(getDefaultAnchorForPeriod('day', today)).toBe('2026-12-11');
    expect(getDefaultAnchorForPeriod('week', today)).toBe('2026-12-06'); // domingo pasado
    expect(getDefaultAnchorForPeriod('month', today)).toBe('2026-11-30'); // último día del mes pasado
  });

  it('construye cuadrículas mensuales L-D completas para meses de 28, 30 y 31 días', () => {
    // Febrero 2026 (28 días, empieza en domingo 1 feb -> lunes de la 1ª semana es 2026-01-26)
    const feb26 = buildMonthCalendarWeeks('2026-02-01');
    expect(feb26).toHaveLength(5);
    expect(feb26[0]!.weekStart).toBe('2026-01-26');
    expect(feb26[0]!.isoWeek).toBe(5);
    expect(feb26.every((w) => w.days.length === 7)).toBe(true);
    const febDaysInMonth = feb26.flatMap((w) => w.days).filter((d) => d.inMonth);
    expect(febDaysInMonth).toHaveLength(28);
    expect(febDaysInMonth[0]!.dateIso).toBe('2026-02-01');
    expect(febDaysInMonth[27]!.dateIso).toBe('2026-02-28');

    // Noviembre 2026 (30 días)
    const nov26 = buildMonthCalendarWeeks('2026-11-01');
    const novDaysInMonth = nov26.flatMap((w) => w.days).filter((d) => d.inMonth);
    expect(novDaysInMonth).toHaveLength(30);
    expect(novDaysInMonth[0]!.dateIso).toBe('2026-11-01');
    expect(novDaysInMonth[29]!.dateIso).toBe('2026-11-30');

    // Diciembre 2026 (31 días)
    const dec26 = buildMonthCalendarWeeks('2026-12-01');
    const decDaysInMonth = dec26.flatMap((w) => w.days).filter((d) => d.inMonth);
    expect(decDaysInMonth).toHaveLength(31);
    expect(decDaysInMonth[0]!.dateIso).toBe('2026-12-01');
    expect(decDaysInMonth[30]!.dateIso).toBe('2026-12-31');
    expect(dec26[0]!.isoWeek).toBe(49);
  });

  it('clasifica el tono de readiness usando los umbrales exactos del backend', () => {
    expect(getReadinessTone(75)).toBe('alta');
    expect(getReadinessTone(74)).toBe('normal');
    expect(getReadinessTone(50)).toBe('normal');
    expect(getReadinessTone(49)).toBe('baja');
    expect(getReadinessTone(null)).toBe('sin_datos');
  });

  it('clasifica sueño, pasos, carga de fuerza y formato compacto de pasos', () => {
    expect(getSleepTone(7.5, 7.5)).toBe('alta');
    expect(getSleepTone(6.8, 7.5)).toBe('normal');
    expect(getSleepTone(6.5, 7.5)).toBe('normal');
    expect(getSleepTone(6.4, 7.5)).toBe('baja');
    expect(getSleepTone(null, 7.5)).toBe('sin_datos');

    expect(getStepsTone(8000, 8000)).toBe('alta');
    expect(getStepsTone(5600, 8000)).toBe('normal');
    expect(getStepsTone(5599, 8000)).toBe('baja');
    expect(getStepsTone(null, 8000)).toBe('sin_datos');

    expect(getStrengthLoadTone(0, false)).toBe('descanso');
    expect(getStrengthLoadTone(0, true)).toBe('ligera');
    expect(getStrengthLoadTone(30, true)).toBe('ligera');
    expect(getStrengthLoadTone(45, true)).toBe('media');
    expect(getStrengthLoadTone(75, true)).toBe('alta');

    expect(formatCompactSteps(850)).toBe('850');
    expect(formatCompactSteps(1000)).toBe('1k');
    expect(formatCompactSteps(9420)).toBe('9.4k');
    expect(formatCompactSteps(12040)).toBe('12k');
  });
});
