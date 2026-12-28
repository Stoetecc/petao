import { describe, expect, it } from 'vitest';
import type { HealthTelemetrySeriesPointDTO } from '../src/shared/types.js';
import {
  AUTONOMIC_QUADRANT_BY_ID,
  AUTONOMIC_QUADRANTS,
  buildAutonomicQuadrantSummary,
  classifyAutonomicQuadrant,
  computeQuadrantDomain,
  formatSignedSigma,
} from '../src/client/lib/autonomicQuadrant.js';

function makeSeriesPoint(
  dateIso: string,
  hrvZ: number | null,
  rhrZ: number | null,
  overrides: Partial<HealthTelemetrySeriesPointDTO> = {}
): HealthTelemetrySeriesPointDTO {
  return {
    dateIso,
    isWeekend: false,
    readinessScore: 75,
    readinessLabel: 'normal',
    hrvMs: hrvZ !== null ? 55 : null,
    hrv7dAvg: 54,
    hrvBaseMean: 52,
    hrvBandRange: [44, 60],
    hrvZ,
    restingHrBpm: rhrZ !== null ? 54 : null,
    rhr7dAvg: 54,
    rhrBaseMean: 55,
    rhrBandRange: [51, 59],
    rhrZ,
    spo2AvgPct: null,
    respiratoryRateBrpm: null,
    respiratoryZ: null,
    skinTempDeviationC: null,
    sleepMinutes: 420,
    sleepHours: 7,
    deepHours: 1.5,
    remHours: 1.5,
    lightHours: 4,
    awakeHours: 0.3,
    sleepEfficiencyPct: 92,
    bedtimeHHMM: '23:30',
    waketimeHHMM: '06:45',
    sleepSpanHours: [23.5, 6.75],
    steps: 8500,
    distanceKm: 6.2,
    activeMinutes: 45,
    activeCaloriesKcal: 420,
    totalCaloriesKcal: 2300,
    preWorkout: false,
    workoutsCount: 0,
    workoutNames: [],
    checkin: null,
    ...overrides,
  };
}

describe('autonomicQuadrant helpers', () => {
  it('classifies all four quadrants and exact axis boundaries correctly with distinct hex colors', () => {
    expect(classifyAutonomicQuadrant(0, 0)).toBe('supercompensation');
    expect(classifyAutonomicQuadrant(0.8, -0.5)).toBe('supercompensation');
    expect(classifyAutonomicQuadrant(0, 0.1)).toBe('coactivation');
    expect(classifyAutonomicQuadrant(1.2, 0.9)).toBe('coactivation');
    expect(classifyAutonomicQuadrant(-0.1, 0)).toBe('low_activation');
    expect(classifyAutonomicQuadrant(-1.1, -0.7)).toBe('low_activation');
    expect(classifyAutonomicQuadrant(-0.1, 0.1)).toBe('sympathetic_fatigue');
    expect(classifyAutonomicQuadrant(-1.4, 1.3)).toBe('sympathetic_fatigue');

    const hexColors = new Set(AUTONOMIC_QUADRANTS.map((q) => q.hex));
    expect(hexColors.size).toBe(4);
    expect(AUTONOMIC_QUADRANT_BY_ID.low_activation.hex).not.toBe(
      AUTONOMIC_QUADRANT_BY_ID.coactivation.hex
    );
  });

  it('computes adaptive symmetric domain and ticks without clipping outliers', () => {
    const compact = computeQuadrantDomain([
      { hrvZ: 1.2, rhrZ: -1.5 },
      { hrvZ: -0.4, rhrZ: 0.7 },
    ]);
    expect(compact.domainMax).toBe(2.2);
    expect(compact.ticks).toEqual([-2, -1, 0, 1, 2]);

    const medium = computeQuadrantDomain([{ hrvZ: 2.4, rhrZ: -0.3 }]);
    expect(medium.domainMax).toBe(3);
    expect(medium.ticks).toEqual([-3, -2, -1, 0, 1, 2, 3]);

    const outlier = computeQuadrantDomain([{ hrvZ: -4.2, rhrZ: 1.1 }]);
    expect(outlier.domainMax).toBeGreaterThanOrEqual(4.5);
    expect(outlier.ticks).toContain(-5);
    expect(outlier.ticks).toContain(5);
  });

  it('formats signed sigma values cleanly', () => {
    expect(formatSignedSigma(0)).toBe('0.0σ');
    expect(formatSignedSigma(-0.04)).toBe('0.0σ');
    expect(formatSignedSigma(0.74)).toBe('+0.7σ');
    expect(formatSignedSigma(-1.26)).toBe('−1.3σ');
    expect(formatSignedSigma(-0.67, 2)).toBe('−0.67σ');
  });

  it('builds summary filtering nulls, keeping last 30 points, trail, centroid7d and distribution', () => {
    const series: HealthTelemetrySeriesPointDTO[] = [];
    // 35 valid days + 2 invalid days interspersed
    for (let i = 1; i <= 35; i++) {
      const day = String(i).padStart(2, '0');
      const dateIso = `2026-11-${day}`;
      const mod = i % 4;
      const coords =
        mod === 1
          ? { hrv: 0.6, rhr: -0.5 } // supercompensation
          : mod === 2
            ? { hrv: 0.8, rhr: 0.7 } // coactivation
            : mod === 3
              ? { hrv: -0.5, rhr: -0.4 } // low_activation
              : { hrv: -1.4, rhr: 1.2 }; // sympathetic_fatigue (outside ±1σ)
      series.push(makeSeriesPoint(dateIso, coords.hrv, coords.rhr));
      if (i === 10) {
        series.push(makeSeriesPoint('2026-11-10b', null, 0.2));
      }
      if (i === 20) {
        series.push(makeSeriesPoint('2026-11-20b', 0.3, null));
      }
    }

    const summary = buildAutonomicQuadrantSummary(series, 30);

    expect(summary.points).toHaveLength(30);
    expect(summary.points[0]?.dateIso).toBe('2026-11-06');
    expect(summary.points[29]?.dateIso).toBe('2026-11-35');
    expect(summary.points[0]?.recency).toBe(0);
    expect(summary.points[29]?.recency).toBe(1);
    expect(summary.points[29]?.isLatest).toBe(true);
    expect(summary.points[28]?.isLatest).toBe(false);
    expect(summary.points.filter((p) => p.isRecent7d)).toHaveLength(7);

    expect(summary.latest?.dateIso).toBe('2026-11-35');
    expect(summary.recentTrail).toHaveLength(7);
    expect(summary.recentTrail[0]?.dateIso).toBe('2026-11-29');
    expect(summary.recentTrail[6]?.dateIso).toBe('2026-11-35');

    expect(summary.centroid7d).not.toBeNull();
    expect(summary.centroid7d?.count).toBe(7);

    const totalCount = summary.distribution.reduce((acc, item) => acc + item.count, 0);
    expect(totalCount).toBe(30);

    // Every mod===0 (i = 8, 12, 16, 20, 24, 28, 32 -> 7 points) is outside ±1σ; the remaining 23 are inside ±1σ
    expect(summary.inNormalBoxCount).toBe(23);
    expect(summary.inNormalBoxPct).toBe(Math.round((23 / 30) * 100));
  });

  it('handles empty and sparse series gracefully', () => {
    const empty = buildAutonomicQuadrantSummary([]);
    expect(empty.points).toEqual([]);
    expect(empty.latest).toBeNull();
    expect(empty.recentTrail).toEqual([]);
    expect(empty.centroid7d).toBeNull();
    expect(empty.inNormalBoxCount).toBe(0);
    expect(empty.inNormalBoxPct).toBe(0);
    expect(empty.distribution.every((d) => d.count === 0 && d.pct === 0)).toBe(true);

    const single = buildAutonomicQuadrantSummary([makeSeriesPoint('2026-12-10', 0.4, -0.2)]);
    expect(single.points).toHaveLength(1);
    expect(single.points[0]?.recency).toBe(1);
    expect(single.points[0]?.isLatest).toBe(true);
    expect(single.recentTrail).toHaveLength(1);
    expect(single.centroid7d).toEqual({
      hrvZ: 0.4,
      rhrZ: -0.2,
      quadrant: 'supercompensation',
      count: 1,
    });
  });
});
