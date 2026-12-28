import { describe, expect, it } from 'vitest';
import {
  DEFAULT_ROUTINE_SORT,
  parseRoutineSortPreference,
  sortRoutines,
} from '../src/client/lib/routine-sort.js';

const sampleRoutines = [
  {
    id: 1,
    name: 'Pecho/Espalda',
    createdAt: 1700000100,
    lastPerformedDateIso: null,
  },
  {
    id: 2,
    name: 'Perna',
    createdAt: 1700000300,
    lastPerformedDateIso: '2026-12-03',
  },
  {
    id: 3,
    name: 'brazo/Hombro',
    createdAt: 1700000200,
    lastPerformedDateIso: '2026-12-05',
  },
  {
    id: 4,
    name: 'Ágil Core',
    createdAt: 1700000400,
    lastPerformedDateIso: null,
  },
];

describe('parseRoutineSortPreference', () => {
  it('returns DEFAULT_ROUTINE_SORT when input is null, empty, malformed, or invalid', () => {
    expect(parseRoutineSortPreference(null)).toEqual(DEFAULT_ROUTINE_SORT);
    expect(parseRoutineSortPreference('')).toEqual(DEFAULT_ROUTINE_SORT);
    expect(parseRoutineSortPreference('{invalid')).toEqual(DEFAULT_ROUTINE_SORT);
    expect(
      parseRoutineSortPreference(JSON.stringify({ sortBy: 'unknown', direction: 'asc' })),
    ).toEqual(DEFAULT_ROUTINE_SORT);
    expect(
      parseRoutineSortPreference(JSON.stringify({ sortBy: 'alphabetical', direction: 'up' })),
    ).toEqual(DEFAULT_ROUTINE_SORT);
  });

  it('parses valid stored preferences', () => {
    expect(
      parseRoutineSortPreference(JSON.stringify({ sortBy: 'lastPerformed', direction: 'desc' })),
    ).toEqual({ sortBy: 'lastPerformed', direction: 'desc' });
    expect(
      parseRoutineSortPreference(JSON.stringify({ sortBy: 'alphabetical', direction: 'asc' })),
    ).toEqual({ sortBy: 'alphabetical', direction: 'asc' });
  });
});

describe('sortRoutines', () => {
  it('does not mutate the input array', () => {
    const copy = [...sampleRoutines];
    const result = sortRoutines(sampleRoutines, { sortBy: 'alphabetical', direction: 'desc' });
    expect(sampleRoutines).toEqual(copy);
    expect(result).not.toBe(sampleRoutines);
  });

  it('sorts alphabetically ascending and descending with Spanish locale', () => {
    const asc = sortRoutines(sampleRoutines, { sortBy: 'alphabetical', direction: 'asc' });
    expect(asc.map((r) => r.name)).toEqual([
      'Ágil Core',
      'brazo/Hombro',
      'Pecho/Espalda',
      'Perna',
    ]);

    const desc = sortRoutines(sampleRoutines, { sortBy: 'alphabetical', direction: 'desc' });
    expect(desc.map((r) => r.name)).toEqual([
      'Perna',
      'Pecho/Espalda',
      'brazo/Hombro',
      'Ágil Core',
    ]);
  });

  it('sorts by createdAt ascending and descending', () => {
    const asc = sortRoutines(sampleRoutines, { sortBy: 'createdAt', direction: 'asc' });
    expect(asc.map((r) => r.id)).toEqual([1, 3, 2, 4]);

    const desc = sortRoutines(sampleRoutines, { sortBy: 'createdAt', direction: 'desc' });
    expect(desc.map((r) => r.id)).toEqual([4, 2, 3, 1]);
  });

  it('sorts by lastPerformed keeping unperformed routines at the end in both directions', () => {
    const asc = sortRoutines(sampleRoutines, { sortBy: 'lastPerformed', direction: 'asc' });
    expect(asc.map((r) => r.id)).toEqual([2, 3, 1, 4]);

    const desc = sortRoutines(sampleRoutines, { sortBy: 'lastPerformed', direction: 'desc' });
    expect(desc.map((r) => r.id)).toEqual([3, 2, 1, 4]);
  });
});
