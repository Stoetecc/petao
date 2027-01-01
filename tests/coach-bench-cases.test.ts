import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/server/db/migrate.js';
import type { DayFeatureVector } from '../src/server/services/analytics/correlations.js';
import {
  computePostCaseOutcome48To72h,
  selectHistoricalBenchCases,
} from '../src/server/services/health-coach/bench-cases.js';
import { shiftDateIso } from '../src/server/utils/time.js';

const openDbs: Database.Database[] = [];

function createMemoryDb(): Database.Database {
  const sqlite = new Database(':memory:');
  openDbs.push(sqlite);
  return sqlite;
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()!.close();
  }
});

function makeDay(
  dateIso: string,
  overrides: Partial<DayFeatureVector> = {}
): DayFeatureVector {
  return {
    dateIso,
    steps: 8000,
    activeMinutes: 45,
    activeCaloriesKcal: 400,
    sleepMinutes: 450,
    sleepDeepMinutes: 90,
    sleepDeepPct: 20,
    sleepDebt7dMinutes: 0,
    bedtimeShifted: 1410,
    restingHrBpm: 54,
    hrvMs: 60,
    readinessScore: 68,
    acwr: 1.0,
    trainingLoad: 20,
    effectiveSets: 0,
    climbingMinutes: 0,
    hasLoadWorkout: false,
    hasPreWorkout: false,
    hasAfternoonPreWorkout: false,
    workoutAvgRir: null,
    workoutPrCount: 0,
    workoutStartHour: null,
    hasClimbing: false,
    hasPullWorkout: false,
    weightedMuscleSets: {},
    cardiacEfficiency: null,
    intraSetRepDropPct: null,
    intraSetRirDrop: null,
    hasCheckin: false,
    perceivedEnergy: null,
    perceivedStress: null,
    tags: [],
    tagSet: new Set(),
    discomforts: {},
    maxDiscomfortSeverity: null,
    activeDiscomfortCount: 0,
    ...overrides,
  };
}

describe('Coach Benchmark Historical Cases (48-72h)', () => {
  it('computePostCaseOutcome48To72h clasifica sustained_strain vs recovered_or_progressed', () => {
    const base = '2026-10-10';
    const strainMap = new Map<string, DayFeatureVector>([
      [base, makeDay(base, { readinessScore: 64, hrvMs: 60 })],
      [shiftDateIso(base, 1), makeDay(shiftDateIso(base, 1), { readinessScore: 55, hrvMs: 52 })],
      [shiftDateIso(base, 2), makeDay(shiftDateIso(base, 2), { readinessScore: 48, hrvMs: 49, sleepMinutes: 390 })],
      [shiftDateIso(base, 3), makeDay(shiftDateIso(base, 3), { readinessScore: 50, hrvMs: 50, sleepMinutes: 400 })],
    ]);

    const strain = computePostCaseOutcome48To72h({
      rangeEndIso: base,
      baselineDay: strainMap.get(base),
      dayMap: strainMap,
    });
    expect(strain.outcomeKind).toBe('sustained_strain');
    expect(strain.readinessDelta).toBe(-15);
    expect(strain.hrvDeltaMs).toBe(-10.5);

    const recMap = new Map<string, DayFeatureVector>([
      [base, makeDay(base, { readinessScore: 58, hrvMs: 55 })],
      [shiftDateIso(base, 1), makeDay(shiftDateIso(base, 1), { readinessScore: 66, hrvMs: 62 })],
      [shiftDateIso(base, 2), makeDay(shiftDateIso(base, 2), { readinessScore: 76, hrvMs: 68, hasLoadWorkout: true, workoutPrCount: 1, workoutAvgRir: 1.5 })],
      [shiftDateIso(base, 3), makeDay(shiftDateIso(base, 3), { readinessScore: 74, hrvMs: 66 })],
    ]);

    const rec = computePostCaseOutcome48To72h({
      rangeEndIso: base,
      baselineDay: recMap.get(base),
      dayMap: recMap,
    });
    expect(rec.outcomeKind).toBe('recovered_or_progressed');
    expect(rec.prsIn72h).toBe(1);
    expect(rec.workoutsIn72h).toBe(1);

    // Rebote fuerte desde basal muy bajo (ej. Ready 14 -> 47.5, HRV +48.6ms) = recovered_or_progressed
    const reboundMap = new Map<string, DayFeatureVector>([
      [base, makeDay(base, { readinessScore: 14, hrvMs: 28.5 })],
      [shiftDateIso(base, 2), makeDay(shiftDateIso(base, 2), { readinessScore: 47.5, hrvMs: 77.1 })],
    ]);
    const rebound = computePostCaseOutcome48To72h({
      rangeEndIso: base,
      baselineDay: reboundMap.get(base),
      dayMap: reboundMap,
    });
    expect(rebound.outcomeKind).toBe('recovered_or_progressed');
    expect(rebound.readinessDelta).toBe(33.5);

    // Persistencia baja sin rebote (ej. Ready 49 -> 48) = sustained_strain
    const flatLowMap = new Map<string, DayFeatureVector>([
      [base, makeDay(base, { readinessScore: 49, hrvMs: 42 })],
      [shiftDateIso(base, 2), makeDay(shiftDateIso(base, 2), { readinessScore: 48, hrvMs: 43 })],
    ]);
    const flatLow = computePostCaseOutcome48To72h({
      rangeEndIso: base,
      baselineDay: flatLowMap.get(base),
      dayMap: flatLowMap,
    });
    expect(flatLow.outcomeKind).toBe('sustained_strain');
  });

  it('selectHistoricalBenchCases selecciona arquetipos diversos separados en el tiempo con seguimiento 48-72h', () => {
    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    const start = '2026-09-01';
    const dayMap = new Map<string, DayFeatureVector>();
    for (let i = 0; i < 40; i += 1) {
      const dateIso = shiftDateIso(start, i);
      dayMap.set(dateIso, makeDay(dateIso));
    }

    // Arquetipos claros separados >= 5 días
    dayMap.set(shiftDateIso(start, 4), makeDay(shiftDateIso(start, 4), { readinessScore: 38, hrvMs: 36 }));
    dayMap.set(shiftDateIso(start, 11), makeDay(shiftDateIso(start, 11), { acwr: 1.48, trainingLoad: 85, hasLoadWorkout: true }));
    dayMap.set(shiftDateIso(start, 18), makeDay(shiftDateIso(start, 18), { sleepMinutes: 310, sleepDebt7dMinutes: 260 }));
    dayMap.set(shiftDateIso(start, 25), makeDay(shiftDateIso(start, 25), { hasClimbing: true, climbingMinutes: 90, maxDiscomfortSeverity: 2 }));
    dayMap.set(shiftDateIso(start, 32), makeDay(shiftDateIso(start, 32), { readinessScore: 84, hasLoadWorkout: true, workoutPrCount: 2, trainingLoad: 55 }));

    const cases = selectHistoricalBenchCases({
      sqlite,
      timeZone: 'Europe/Madrid',
      sleepGoalMinutes: 450,
      period: 'day',
      maxCases: 5,
      dayMapOverride: dayMap,
    });

    expect(cases).toHaveLength(5);
    expect(cases.map((c) => c.archetype)).toEqual([
      'autonomic_drop',
      'high_load_acwr',
      'sleep_deficit',
      'climbing_or_discomfort',
      'peak_performance',
    ]);
  });

  it('searchEmbeddingDocs filtra por maxDateIso para aislar corridas históricas de coach:bench', async () => {
    const { searchEmbeddingDocs, upsertEmbeddingDoc } = await import(
      '../src/server/services/health-coach/playbook-store.js'
    );
    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    upsertEmbeddingDoc(sqlite, {
      docKey: 'workout:past',
      docType: 'workout_note',
      dateIso: '2026-10-01',
      title: 'Nota pasada',
      contentText: 'Buena sesión previa',
      embedding: [1, 0, 0],
      model: 'emb-test',
    });
    upsertEmbeddingDoc(sqlite, {
      docKey: 'workout:future',
      docType: 'workout_note',
      dateIso: '2026-11-15',
      title: 'Nota futura',
      contentText: 'Dato futuro que no debe filtrarse',
      embedding: [1, 0, 0],
      model: 'emb-test',
    });

    const hits = searchEmbeddingDocs(sqlite, [1, 0, 0], {
      maxDateIso: '2026-10-15',
      model: 'emb-test',
    });
    expect(hits.map((h) => h.docKey)).toEqual(['workout:past']);
  });
});
