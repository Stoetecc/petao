import { describe, expect, it } from 'vitest';
import {
  effectiveCorrelationSampleSize,
  mannWhitneyUTest,
  theilSenSlope,
} from '../src/server/services/analytics/stats-rigor.js';
import { buildCoachInput, buildCoachPresetsAnalytics, type CoachGoals } from '../src/server/services/analytics/index.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type { HealthDailyRow } from '../src/server/services/analytics/index.js';

const TEST_GOALS: CoachGoals = {
  stepsWeekly: 70_000,
  sleepMinutes: 450,
  weightKg: null,
};

function makeDailyLog(dateIso: string, overrides: Partial<HealthDailyRow> = {}): HealthDailyRow {
  return {
    dateIso,
    steps: 8000,
    activeMinutes: 45,
    activeCaloriesKcal: 450,
    totalCaloriesKcal: 2200,
    distanceMeters: 6000,
    sleepMinutes: 450,
    sleepDeepMinutes: 90,
    sleepRemMinutes: 100,
    sleepLightMinutes: 260,
    sleepAwakeMinutes: 15,
    sleepStartAt: `${shiftDateIso(dateIso, -1)}T23:30:00`,
    sleepEndAt: `${dateIso}T07:00:00`,
    sleepSessions: 1,
    restingHrBpm: 54,
    hrvMs: 65,
    spo2AvgPct: 97,
    respiratoryRateBrpm: 14,
    skinTempDeviationC: 0,
    ...overrides,
  };
}

describe('Auditoría Bloque 2 — Motor Analítico 2.0 y Poda de Ruido', () => {
  it('mannWhitneyUTest aplica corrección de continuidad y no da p < 0.05 en n1=3, n2=3', () => {
    const res = mannWhitneyUTest([1, 2, 3], [10, 20, 30]);
    expect(res).not.toBeNull();
    // El p-valor exacto bilateral para n1=3, n2=3 con U=0 es 0.10; nunca debe ser < 0.05
    expect(res!.pValue).toBeGreaterThanOrEqual(0.05);
  });

  it('theilSenSlope calcula estimatedDelta correcto aunque los puntos lleguen desordenados', () => {
    const unordered = [
      { x: 4, y: 14 },
      { x: 0, y: 10 },
      { x: 2, y: 12 },
      { x: 1, y: 11 },
      { x: 3, y: 13 },
    ];
    const res = theilSenSlope(unordered);
    expect(res).not.toBeNull();
    expect(res!.slope).toBe(1);
    expect(res!.estimatedDelta).toBe(4);
  });

  it('effectiveCorrelationSampleSize usa producto AR(1) conjunto en vez de penalizar por una sola serie autocorrelacionada', () => {
    // X alternante (r1 <= 0) vs Y altamente autocorrelacionada (r1 > 0.8)
    const xs = Array.from({ length: 30 }, (_, i) => (i % 2 === 0 ? 10 : 0));
    const ys = Array.from({ length: 30 }, (_, i) => 50 + i * 2);
    const nEff = effectiveCorrelationSampleSize(xs, ys);
    expect(nEff).toBe(30);
  });

  it('neat_goal_hit no dispara "Objetivo semanal de pasos cumplido" el lunes al 15%', () => {
    // 2026-12-21 es lunes
    const logs: HealthDailyRow[] = [makeDailyLog('2026-12-21', { steps: 10_500 })];
    const analytics = buildCoachPresetsAnalytics({
      period: 'week',
      rangeStart: '2026-12-21',
      window: '30d',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: { ...TEST_GOALS, stepsWeekly: 70_000 },
      timeZone: 'Europe/Madrid',
      todayIso: '2026-12-21',
    });

    const neatHit = analytics.signals.find((s) => s.kind === 'neat_goal_hit');
    expect(neatHit).toBeUndefined();
  });

  it('activity.acwr en coach-input está desacoplado ([-6..0] vs [-27..-7])', () => {
    const endIso = '2026-12-28';
    const logs: HealthDailyRow[] = [];
    for (let d = -27; d <= 0; d += 1) {
      const dateIso = shiftDateIso(endIso, d);
      // 3 semanas previas: 30 min/día; última semana: 60 min/día -> ACWR desacoplado = 2.00 (acoplado sería 60/37.5 = 1.60)
      logs.push(makeDailyLog(dateIso, { activeMinutes: d >= -6 ? 60 : 30 }));
    }
    const input = buildCoachInput({
      period: 'day',
      rangeStart: endIso,
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: TEST_GOALS,
      todayIso: endIso,
    });
    expect(input.activity.acwr.ratio).toBe(2);
  });

  it('window30dRows en period=month usa los 30 días previos al mes sin contaminar zScore30d', () => {
    const logs: HealthDailyRow[] = [];
    // Noviembre 2026 (30 días previos): HRV oscila entre 58 y 62 (mediana 60)
    for (let d = 1; d <= 30; d += 1) {
      const iso = `2026-11-${String(d).padStart(2, '0')}`;
      logs.push(makeDailyLog(iso, { hrvMs: 58 + (d % 5) }));
    }
    // Diciembre 2026 (mes evaluado): HRV sube claramente a 80 ms
    for (let d = 1; d <= 20; d += 1) {
      const iso = `2026-12-${String(d).padStart(2, '0')}`;
      logs.push(makeDailyLog(iso, { hrvMs: 80 }));
    }
    const input = buildCoachInput({
      period: 'month',
      rangeStart: '2026-12-01',
      dailyLogs: logs,
      bodyMetrics: [],
      workouts: [],
      goals: TEST_GOALS,
      todayIso: '2026-12-20',
    });
    expect(input.recovery.hrvMs.zScore30d).not.toBeNull();
    expect(input.recovery.hrvMs.zScore30d!).toBeGreaterThan(2);
  });
});
