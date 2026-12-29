import { describe, expect, it } from 'vitest';
import {
  lag1Autocorrelation,
  medianOf,
  mulberry32,
} from '../src/server/services/analytics/stats-rigor.js';
import { computeUnifiedReadiness } from '../src/server/services/analytics/readiness.js';
import { computeRobustZScore } from '../src/server/services/analytics/health-features/stats.js';
import { computeEstimated1Rm } from '../src/server/services/fitness/shared.js';
import {
  computeAerobicEfficiencyMetersPerBeat,
  computeAerobicLoadScore,
} from '../src/server/services/fitness/cardio-overview.js';
import {
  buildWorkoutGpxXml,
  buildWorkoutTcxXml,
  mergeAndAnalyzeWorkoutTelemetry,
  parseTcxPayload,
} from '../src/server/utils/workout-telemetry.js';
import {
  extractDateIsoFromCivil,
  extractLocalDateTimeIso,
  extractNumericValue,
  extractRollupValue,
} from '../src/server/services/google-health/parsers.js';
import {
  getLocalDatePartsInTz,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../src/server/utils/time.js';

describe('Property-Based & Adversarial Fuzzing (PRNG determinista)', () => {
  it('stats-rigor, readiness y helpers numéricos resisten NaN/Infinity y respetan cotas', () => {
    const rng = mulberry32(42);
    for (let i = 0; i < 150; i += 1) {
      const vals = Array.from({ length: 12 }, () => {
        const r = rng();
        if (r < 0.1) return Number.NaN;
        if (r < 0.15) return Number.POSITIVE_INFINITY;
        if (r < 0.2) return Number.NEGATIVE_INFINITY;
        return (rng() - 0.5) * 100;
      });
      const med = medianOf(vals);
      expect(med === null || Number.isFinite(med)).toBe(true);
      const ac = lag1Autocorrelation(vals);
      expect(Number.isFinite(ac)).toBe(true);
      expect(ac).toBeGreaterThanOrEqual(-0.95);
      expect(ac).toBeLessThanOrEqual(0.95);

      const z = computeRobustZScore(vals[0] ?? null, vals);
      expect(z === null || Number.isFinite(z)).toBe(true);

      const readiness = computeUnifiedReadiness({
        hrvZ: vals[0] ?? null,
        rhrZ: vals[1] ?? null,
        sleepDebt7dMin: vals[2] ?? null,
      });
      expect(readiness.score === null || (Number.isFinite(readiness.score) && readiness.score >= 0 && readiness.score <= 100)).toBe(true);
    }

    expect(computeEstimated1Rm(Number.POSITIVE_INFINITY, 5)).toBe(0);
    expect(computeEstimated1Rm(Number.NaN, 5)).toBe(0);
    expect(computeAerobicLoadScore({ hrZones: null, activeZoneMinutes: null, durationMinutes: -30, elevationGainMeters: -200 })).toBe(0);
    expect(computeAerobicEfficiencyMetersPerBeat(Number.POSITIVE_INFINITY, 30, 150)).toBeNull();
  });

  it('workout-telemetry resiste TCX/GPX maliciosos (<DistanceMeters> 1e12, fechas extremas, NaN)', () => {
    const evilTcx = `
      <TrainingCenterDatabase><Activities><Activity><Lap><Track>
        <Trackpoint><Time>275760-09-13T00:00:00Z</Time><DistanceMeters>100000000000</DistanceMeters></Trackpoint>
        <Trackpoint><Time>2026-06-01T10:00:00Z</Time><Position><LatitudeDegrees>999</LatitudeDegrees><LongitudeDegrees>-999</LongitudeDegrees></Position><DistanceMeters>1000000000</DistanceMeters></Trackpoint>
        <Trackpoint><Time>2026-06-01T10:05:00Z</Time><DistanceMeters>1500</DistanceMeters><HeartRateBpm><Value>155</Value></HeartRateBpm></Trackpoint>
        <Trackpoint><Time>truncated
    `;
    const pts = parseTcxPayload(evilTcx);
    expect(pts.every((p) => p.distMeters === null || p.distMeters <= 500_000)).toBe(true);

    const startedAtSec = Math.floor(Date.parse('2026-06-01T10:00:00Z') / 1000);
    const analyzed = mergeAndAnalyzeWorkoutTelemetry({
      startedAtSec,
      finishedAtSec: startedAtSec + 1800,
      durationMinutes: 30,
      workoutAvgHrBpm: 150,
      workoutDistanceMeters: 5000,
      workoutElevationGainMeters: null,
      workoutSteps: null,
      tcxPoints: pts,
      intradayHrSamples: [],
      intradayDistanceBuckets: [],
      intradayStepsBuckets: [],
      intradayAltitudeBuckets: [],
    });
    expect(analyzed.splits.length).toBeLessThanOrEqual(501);

    const gpx = buildWorkoutGpxXml(
      { name: 'Test <Evil>', dateIso: '2026-06-01', startedAt: Number.NaN, activityKind: 'other' },
      {
        placeLabel: null,
        series: [
          { tSec: 0, distMeters: 0, lat: Number.NaN, lon: 0, altMeters: Number.POSITIVE_INFINITY, hrBpm: 140, paceSecPerKm: null, cadenceSpm: null },
          { tSec: 60, distMeters: 200, lat: 40.4, lon: -3.7, altMeters: 600, hrBpm: 145, paceSecPerKm: 300, cadenceSpm: 170 },
        ],
      }
    );
    expect(gpx).not.toContain('NaN');
    expect(gpx).not.toContain('Infinity');

    const tcx = buildWorkoutTcxXml(
      { name: 'Test', startedAt: Number.NaN, durationMinutes: 10, distanceMeters: Number.NaN, caloriesKcal: 100, activityKind: 'other' },
      {
        summary: analyzed.summary,
        series: [
          { tSec: 0, distMeters: Number.NaN, lat: Number.NaN, lon: -3.7, altMeters: Number.NaN, hrBpm: 140, paceSecPerKm: null, cadenceSpm: null },
        ],
      }
    );
    expect(tcx).not.toContain('NaN');
    expect(tcx).not.toContain('Infinity');
  });

  it('google-health parsers rechazan fechas inválidas, Infinity y objetos anidados 500 niveles', () => {
    expect(extractRollupValue('steps', { steps: { countSum: 'Infinity' } })).toBeNull();
    expect(extractRollupValue('distance', { distance: { millimetersSum: 'N/A' } })).toBeNull();
    expect(extractRollupValue('active-energy-burned', { activeEnergyBurned: { kcalSum: '{}' } })).toBeNull();

    expect(extractDateIsoFromCivil('2026-02-31')).toBeNull();
    expect(extractDateIsoFromCivil('2026-99-99')).toBeNull();
    expect(extractDateIsoFromCivil({ year: 2026, month: 99, day: -5 })).toBeNull();
    expect(extractDateIsoFromCivil({ year: 2024, month: 2, day: 29 })).toBe('2024-02-29');

    expect(
      extractLocalDateTimeIso(null, { year: 2026, month: 10, day: 10, hours: 10, minutes: 99, seconds: -5 }, 'Europe/Madrid')
    ).toBeNull();

    // Profundidad 500 sin stack overflow
    let deep: Record<string, unknown> = { val: 42 };
    for (let i = 0; i < 500; i += 1) deep = { child: deep };
    expect(extractNumericValue(deep)).toBeNull();
  });

  it('time.ts mantiene reversibilidad shiftDateIso y rechaza fechas/horas imposibles en DST', () => {
    const tzs = ['Europe/Madrid', 'America/New_York', 'Australia/Lord_Howe', 'Pacific/Kiritimati', 'UTC'];
    for (const tz of tzs) {
      for (const epoch of [
        Date.parse('2024-02-29T12:00:00Z') / 1000,
        Date.parse('2026-03-29T01:30:00Z') / 1000,
        Date.parse('2026-10-25T01:30:00Z') / 1000,
      ]) {
        const parts = getLocalDatePartsInTz(epoch, tz);
        expect(shiftDateIso(shiftDateIso(parts.iso, 14), -14)).toBe(parts.iso);
      }
    }
    expect(parseLocalDateTimeIsoToUnixInTz('2026-02-31T25:99:00', 'Europe/Madrid')).toBeNull();
  });
});
