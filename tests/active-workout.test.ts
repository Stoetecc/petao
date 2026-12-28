import { afterEach, describe, expect, it } from 'vitest';
import {
  buildInitialSetsForExercise,
  buildNewSetForBlock,
  buildWarmupClimbingRoutes,
  computeTargetDefaultReps,
  formatKg,
  formatReps,
  formatSetPerformance,
  getClimbingColorRole,
  getCopyableWeightForSet,
  hasHalfRep,
  isLikelyWarmupSet,
  parseLoadOptionsInput,
  parseReps,
  shouldDisplayBlockSuggestedTarget,
  stepRepsInput,
  stepWeightInput,
  toDraftClimbingPlan,
  toggleHalfRepInput,
  type ActiveWorkoutDraft,
} from '../src/client/lib/active-workout.js';
import {
  ACTIVE_DRAFT_KEY,
  getActiveWorkoutDraft,
  loadDraft,
  parseDraftClimbingPlan,
  parseDraftTacticalBriefing,
  resetActiveWorkoutDraftStoreForTests,
  setActiveWorkoutDraft,
  subscribeActiveWorkoutDraft,
} from '../src/client/lib/active-workout-store.js';

describe('active-workout helpers', () => {
  describe('computeTargetDefaultReps', () => {
    it('computes the rounded midpoint between min and max target reps', () => {
      expect(computeTargetDefaultReps(8, 12)).toBe(10);
      expect(computeTargetDefaultReps(6, 8)).toBe(7);
      expect(computeTargetDefaultReps(8, 10)).toBe(9);
      expect(computeTargetDefaultReps(6, 9)).toBe(8);
    });

    it('falls back to targetRepsMin when targetRepsMax is null or undefined', () => {
      expect(computeTargetDefaultReps(10, null)).toBe(10);
      expect(computeTargetDefaultReps(5, undefined)).toBe(5);
      expect(computeTargetDefaultReps(0, null)).toBe(1);
    });
  });

  describe('formatKg and stepWeightInput', () => {
    it('increments and decrements weight by 2.5 kg and 10 kg without floating-point drift', () => {
      expect(stepWeightInput('', 2.5)).toBe('2.5');
      expect(stepWeightInput('', 10)).toBe('10');
      expect(stepWeightInput('60', 2.5)).toBe('62.5');
      expect(stepWeightInput('62.5', 2.5)).toBe('65');
      expect(stepWeightInput('65', 10)).toBe('75');
      expect(stepWeightInput('62,5', 2.5)).toBe('65');
      expect(stepWeightInput('11.25', 2.5)).toBe('13.75');
    });

    it('clamps decrements at 0 kg', () => {
      expect(stepWeightInput('5', -10)).toBe('0');
      expect(stepWeightInput('', -2.5)).toBe('0');
      expect(stepWeightInput('2.5', -2.5)).toBe('0');
      expect(formatKg(80)).toBe('80');
      expect(formatKg(82.5)).toBe('82.5');
    });
  });

  describe('stepRepsInput, formatReps, parseReps, hasHalfRep & toggleHalfRepInput', () => {
    it('increments and decrements reps by 1, preserves half reps, and clamps at 0', () => {
      expect(stepRepsInput('10', 1)).toBe('11');
      expect(stepRepsInput('10', -1)).toBe('9');
      expect(stepRepsInput('8.5', 1)).toBe('9.5');
      expect(stepRepsInput('8,5', -1)).toBe('7.5');
      expect(stepRepsInput('0.5', -1)).toBe('0');
      expect(stepRepsInput('', 1)).toBe('1');
      expect(stepRepsInput('', -1)).toBe('0');
      expect(stepRepsInput('0', -1)).toBe('0');
    });

    it('formats and parses reps in 0.5 steps', () => {
      expect(formatReps(8)).toBe('8');
      expect(formatReps(8.5)).toBe('8.5');
      expect(formatReps(0.5)).toBe('0.5');
      expect(parseReps('8,5')).toBe(8.5);
      expect(parseReps('8.3')).toBe(8.5);
      expect(parseReps('-2')).toBe(0);
      expect(parseReps('9999')).toBe(5000);
    });

    it('detects and toggles half reps (+0.5 / -0.5) and clamps at [0, 5000]', () => {
      expect(hasHalfRep('8')).toBe(false);
      expect(hasHalfRep('0')).toBe(false);
      expect(hasHalfRep('8.5')).toBe(true);
      expect(hasHalfRep('8,5')).toBe(true);
      expect(hasHalfRep('0.5')).toBe(true);

      expect(toggleHalfRepInput('8')).toBe('8.5');
      expect(toggleHalfRepInput('8.5')).toBe('8');
      expect(toggleHalfRepInput('8,5')).toBe('8');
      expect(toggleHalfRepInput('')).toBe('0.5');
      expect(toggleHalfRepInput('0')).toBe('0.5');
      expect(toggleHalfRepInput('0.5')).toBe('0');
      expect(toggleHalfRepInput('5000')).toBe('5000');
    });
  });

  describe('buildInitialSetsForExercise', () => {
    it('auto-fills exact previous session set count and values even when exceeding fallbackCount or 5 sets', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [
          { setType: 'warmup', weightKg: 40, reps: 12, rir: 3 },
          { setType: 'normal', weightKg: 60, reps: 10, rir: 2 },
          { setType: 'normal', weightKg: 70, reps: 8, rir: 1 },
          { setType: 'normal', weightKg: 75, reps: 6.5, rir: 0 },
          { setType: 'dropset', weightKg: 55, reps: 10, rir: null },
          { setType: 'failure', weightKg: 45, reps: 12 },
        ],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'weight',
        makeUid: () => `s-${++seq}`,
      });

      expect(rows).toHaveLength(6);
      expect(rows[0]).toEqual({
        uid: 's-1',
        setType: 'warmup',
        weightInput: '40',
        loadLabel: null,
        repsInput: '12',
        rirInput: '3',
        isCompleted: false,
      });
      expect(rows[3]).toEqual({
        uid: 's-4',
        setType: 'normal',
        weightInput: '75',
        loadLabel: null,
        repsInput: '6.5',
        rirInput: '0',
        isCompleted: false,
      });
      expect(rows[4]?.rirInput).toBe('');
      expect(rows[5]?.setType).toBe('failure');
    });

    it('supports options and bodyweight load modes when auto-filling from previous session', () => {
      let seq = 0;
      const optionRows = buildInitialSetsForExercise({
        prevSets: [
          { weightKg: 0, loadLabel: '1 pierna', reps: 10 },
          { weightKg: 0, loadLabel: null, reps: 12 },
        ],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'options',
        defaultLoadLabel: '2 piernas',
        makeUid: () => `opt-${++seq}`,
      });

      expect(optionRows[0]?.weightInput).toBe('');
      expect(optionRows[0]?.loadLabel).toBe('1 pierna');
      expect(optionRows[0]?.repsInput).toBe('10');
      expect(optionRows[1]?.loadLabel).toBe('2 piernas');

      const bwRows = buildInitialSetsForExercise({
        prevSets: [{ weightKg: 20, reps: 15 }],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'bodyweight',
        makeUid: () => 'bw-1',
      });
      expect(bwRows[0]?.weightInput).toBe('');
      expect(bwRows[0]?.loadLabel).toBeNull();
      expect(bwRows[0]?.repsInput).toBe('15');
    });

    it('creates fallbackCount empty sets with fallbackReps when there is no previous session', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [],
        fallbackCount: 4,
        fallbackReps: 10,
        loadMode: 'weight',
        makeUid: () => `empty-${++seq}`,
      });

      expect(rows).toHaveLength(4);
      for (const row of rows) {
        expect(row.setType).toBe('normal');
        expect(row.weightInput).toBe('');
        expect(row.loadLabel).toBeNull();
        expect(row.repsInput).toBe('10');
        expect(row.rirInput).toBe('');
        expect(row.isCompleted).toBe(false);
      }
    });

    it('overrides working sets (normal, failure) with suggestedTarget while preserving warmup and dropset', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [
          { setType: 'warmup', weightKg: 40, reps: 12, rir: 4 },
          { setType: 'normal', weightKg: 70, reps: 8, rir: 2 },
          { setType: 'failure', weightKg: 70, reps: 7.5, rir: 0 },
          { setType: 'dropset', weightKg: 50, reps: 10, rir: 1 },
        ],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'weight',
        suggestedTarget: {
          recommendedWeightKg: 72.5,
          recommendedReps: 6,
          recommendedRir: 2,
        },
        makeUid: () => `sug-${++seq}`,
      });

      expect(rows).toHaveLength(4);
      // Warmup stays untouched
      expect(rows[0]).toMatchObject({
        setType: 'warmup',
        weightInput: '40',
        repsInput: '12',
        rirInput: '4',
      });
      // Normal & failure get suggested target
      expect(rows[1]).toMatchObject({
        setType: 'normal',
        weightInput: '72.5',
        repsInput: '6',
        rirInput: '2',
      });
      expect(rows[2]).toMatchObject({
        setType: 'failure',
        weightInput: '72.5',
        repsInput: '6',
        rirInput: '2',
      });
      // Dropset stays untouched
      expect(rows[3]).toMatchObject({
        setType: 'dropset',
        weightInput: '50',
        repsInput: '10',
        rirInput: '1',
      });
    });

    it('respects bodyweight, options (keeping loadLabel), custom_number and null recommendedWeightKg fallback', () => {
      let seq = 0;
      const bwRows = buildInitialSetsForExercise({
        prevSets: [{ setType: 'normal', weightKg: 20, reps: 12, rir: 2 }],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'bodyweight',
        suggestedTarget: {
          recommendedWeightKg: 25,
          recommendedReps: 13,
          recommendedRir: 1,
        },
        makeUid: () => `bw-s-${++seq}`,
      });
      expect(bwRows[0]).toMatchObject({
        weightInput: '',
        loadLabel: null,
        repsInput: '13',
        rirInput: '1',
      });

      const optRows = buildInitialSetsForExercise({
        prevSets: [{ setType: 'normal', weightKg: 0, loadLabel: '1 pierna', reps: 10, rir: 2 }],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'options',
        defaultLoadLabel: '2 piernas',
        suggestedTarget: {
          recommendedWeightKg: null,
          recommendedReps: 11,
          recommendedRir: 1,
        },
        makeUid: () => `opt-s-${++seq}`,
      });
      expect(optRows[0]).toMatchObject({
        weightInput: '',
        loadLabel: '1 pierna',
        repsInput: '11',
        rirInput: '1',
      });

      const customRows = buildInitialSetsForExercise({
        prevSets: [{ setType: 'normal', weightKg: 6, reps: 10, rir: 2 }],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'custom_number',
        suggestedTarget: {
          recommendedWeightKg: 7,
          recommendedReps: 8,
          recommendedRir: 2,
        },
        makeUid: () => `cn-s-${++seq}`,
      });
      expect(customRows[0]).toMatchObject({
        weightInput: '7',
        repsInput: '8',
        rirInput: '2',
      });

      // When recommendedWeightKg is null on a weighted exercise, keep previous weight
      const fallbackWeightRows = buildInitialSetsForExercise({
        prevSets: [{ setType: 'normal', weightKg: 60, reps: 8, rir: 2 }],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'weight',
        suggestedTarget: {
          recommendedWeightKg: null,
          recommendedReps: 9,
          recommendedRir: 1,
        },
        makeUid: () => `fw-${++seq}`,
      });
      expect(fallbackWeightRows[0]).toMatchObject({
        weightInput: '60',
        repsInput: '9',
        rirInput: '1',
      });
    });

    it('creates fallbackCount sets with suggestedTarget when prevSets is empty (new exercise)', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'weight',
        suggestedTarget: {
          recommendedWeightKg: null,
          recommendedReps: 10,
          recommendedRir: 2,
        },
        makeUid: () => `new-${++seq}`,
      });

      expect(rows).toHaveLength(3);
      for (const row of rows) {
        expect(row).toMatchObject({
          setType: 'normal',
          weightInput: '',
          loadLabel: null,
          repsInput: '10',
          rirInput: '2',
          isCompleted: false,
        });
      }
    });

    it('preserves ramp-up pyramid sets and applies suggestedTarget only to the heaviest working sets', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [
          { setType: 'normal', weightKg: 20, reps: 11, rir: 4 },
          { setType: 'normal', weightKg: 50, reps: 10, rir: 3 },
          { setType: 'normal', weightKg: 70, reps: 10, rir: 2 },
          { setType: 'normal', weightKg: 90, reps: 5, rir: 2 },
          { setType: 'normal', weightKg: 90, reps: 5, rir: 1 },
        ],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'weight',
        suggestedTarget: {
          recommendedWeightKg: 92.5,
          recommendedReps: 5,
          recommendedRir: 2,
        },
        makeUid: () => `pyr-${++seq}`,
      });

      expect(rows).toHaveLength(5);
      expect(rows[0]).toMatchObject({ weightInput: '20', repsInput: '11', rirInput: '4' });
      expect(rows[1]).toMatchObject({ weightInput: '50', repsInput: '10', rirInput: '3' });
      expect(rows[2]).toMatchObject({ weightInput: '70', repsInput: '10', rirInput: '2' });
      expect(rows[3]).toMatchObject({ weightInput: '92.5', repsInput: '5', rirInput: '2' });
      expect(rows[4]).toMatchObject({ weightInput: '92.5', repsInput: '5', rirInput: '2' });
    });

    it('preserves back-off sets after a top set when suggestedTarget is present', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [
          { setType: 'normal', weightKg: 90, reps: 5, rir: 1 },
          { setType: 'normal', weightKg: 80, reps: 8, rir: 2 },
          { setType: 'normal', weightKg: 80, reps: 8, rir: 1 },
        ],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'weight',
        suggestedTarget: {
          recommendedWeightKg: 92.5,
          recommendedReps: 5,
          recommendedRir: 2,
        },
        makeUid: () => `bo-${++seq}`,
      });

      expect(rows[0]).toMatchObject({ weightInput: '92.5', repsInput: '5', rirInput: '2' });
      expect(rows[1]).toMatchObject({ weightInput: '80', repsInput: '8', rirInput: '2' });
      expect(rows[2]).toMatchObject({ weightInput: '80', repsInput: '8', rirInput: '1' });
    });

    it('applies suggestedTarget only to the lowest-assistance working set in assisted mode', () => {
      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [
          { setType: 'normal', weightKg: 20, reps: 10, rir: 3 },
          { setType: 'normal', weightKg: 10, reps: 8, rir: 2 },
          { setType: 'normal', weightKg: 0, reps: 6, rir: 1 },
        ],
        fallbackCount: 3,
        fallbackReps: 8,
        loadMode: 'assisted',
        suggestedTarget: {
          recommendedWeightKg: 0,
          recommendedReps: 7,
          recommendedRir: 1,
        },
        makeUid: () => `as-${++seq}`,
      });

      expect(rows[0]).toMatchObject({ weightInput: '20', repsInput: '10', rirInput: '3' });
      expect(rows[1]).toMatchObject({ weightInput: '10', repsInput: '8', rirInput: '2' });
      expect(rows[2]).toMatchObject({ weightInput: '0', repsInput: '7', rirInput: '1' });
    });
  });

  describe('getCopyableWeightForSet', () => {
    it('returns null when the current set has a previous session record', () => {
      expect(
        getCopyableWeightForSet([{ weightInput: '' }], 0, { weightKg: 72.5 })
      ).toBeNull();
      expect(
        getCopyableWeightForSet([{ weightInput: '60' }, { weightInput: '' }], 1, {
          weightKg: 60,
        })
      ).toBeNull();
      expect(
        getCopyableWeightForSet([{ weightInput: '60' }, { weightInput: '' }], 1, {
          weightKg: 0,
        })
      ).toBeNull();
    });

    it('returns null when the current set already has a weight value', () => {
      expect(
        getCopyableWeightForSet([{ weightInput: '60' }, { weightInput: '60' }], 1, null)
      ).toBeNull();
      expect(
        getCopyableWeightForSet([{ weightInput: '60' }, { weightInput: '0' }], 1, undefined)
      ).toBeNull();
    });

    it('copies the weight from the nearest earlier set with weight > 0 when there is no previous session record', () => {
      expect(
        getCopyableWeightForSet([{ weightInput: '55' }, { weightInput: '' }], 1, null)
      ).toEqual({ weightKg: 55, source: 'prev_set' });

      expect(
        getCopyableWeightForSet(
          [{ weightInput: '55' }, { weightInput: '' }, { weightInput: '' }],
          2
        )
      ).toEqual({ weightKg: 55, source: 'prev_set' });

      expect(getCopyableWeightForSet([{ weightInput: '' }], 0, null)).toBeNull();
    });
  });

  describe('buildNewSetForBlock', () => {
    it('always creates an empty set row with normal type and optional defaultLoadLabel', () => {
      const emptyRow = buildNewSetForBlock('s-new');
      expect(emptyRow).toEqual({
        uid: 's-new',
        setType: 'normal',
        weightInput: '',
        loadLabel: null,
        repsInput: '',
        rirInput: '',
        isCompleted: false,
      });

      const withOptionDefault = buildNewSetForBlock('s-opt', '2 piernas');
      expect(withOptionDefault).toEqual({
        uid: 's-opt',
        setType: 'normal',
        weightInput: '',
        loadLabel: '2 piernas',
        repsInput: '',
        rirInput: '',
        isCompleted: false,
      });
    });
  });

  describe('parseLoadOptionsInput', () => {
    it('splits by commas or newlines, trims, deduplicates case-insensitively, and caps at 12', () => {
      expect(parseLoadOptionsInput(' 2 piernas, 1 pierna, 2 Piernas , , ')).toEqual([
        '2 piernas',
        '1 pierna',
      ]);
      expect(parseLoadOptionsInput('Banda suave\nMedia\r\nFuerte')).toEqual([
        'Banda suave',
        'Media',
        'Fuerte',
      ]);
      const fifteen = Array.from({ length: 15 }, (_, i) => `Opción ${i + 1}`).join(',');
      expect(parseLoadOptionsInput(fifteen)).toHaveLength(12);
    });
  });

  describe('formatSetPerformance', () => {
    it('formats each exercise load mode appropriately', () => {
      expect(
        formatSetPerformance({ loadMode: 'weight', weightKg: 82.5, reps: 8 })
      ).toBe('82.5kg × 8');
      expect(
        formatSetPerformance({ loadMode: 'weight', weightKg: 82.5, reps: 8.5 })
      ).toBe('82.5kg × 8.5');
      expect(
        formatSetPerformance({ loadMode: 'bodyweight', weightKg: 0, reps: 15 })
      ).toBe('15 reps');
      expect(
        formatSetPerformance({
          loadMode: 'options',
          weightKg: 0,
          loadLabel: '1 pierna',
          reps: 10,
        })
      ).toBe('1 pierna × 10');
      expect(
        formatSetPerformance({
          loadMode: 'custom_number',
          loadUnit: 'placa',
          weightKg: 6,
          reps: 12,
        })
      ).toBe('6 placa × 12');
    });
  });

  describe('shouldDisplayBlockSuggestedTarget', () => {
    const sampleTarget = {
      recommendedWeightKg: 22.5,
      recommendedReps: 8,
      recommendedRir: 2,
      progressionAction: 'push' as const,
      rationale: 'Sube carga',
      lastEquipment: 'dumbbell' as const,
    };

    it('returns true when block equipment matches lastEquipment or either is unset', () => {
      expect(
        shouldDisplayBlockSuggestedTarget({ equipment: 'dumbbell', suggestedTarget: sampleTarget })
      ).toBe(true);
      expect(
        shouldDisplayBlockSuggestedTarget({ equipment: null, suggestedTarget: sampleTarget })
      ).toBe(true);
      expect(
        shouldDisplayBlockSuggestedTarget({
          equipment: 'barbell',
          suggestedTarget: { ...sampleTarget, lastEquipment: null },
        })
      ).toBe(true);
    });

    it('returns false when block equipment differs from lastEquipment or suggestedTarget is absent', () => {
      expect(
        shouldDisplayBlockSuggestedTarget({ equipment: 'barbell', suggestedTarget: sampleTarget })
      ).toBe(false);
      expect(
        shouldDisplayBlockSuggestedTarget({ equipment: 'dumbbell', suggestedTarget: null })
      ).toBe(false);
    });
  });

  describe('climbing pre-workout plan helpers', () => {
    it('maps climbing context to DraftClimbingPlan, prioritizes color roles and builds warmup routes', () => {
      const plan = toDraftClimbingPlan({
        lastDateIso: '2026-12-08',
        daysSinceLast: 3,
        lastDurationMinutes: 70,
        lastTotalRoutes: 8,
        lastCompletedRoutes: 7,
        lastBestRouteLabel: 'Morado (6B-6C+)',
        sessionsLast14d: 3,
        climbingMusclesFreshnessPct: 86,
        progressionAction: 'push',
        recommendedMinRoutes: 7,
        recommendedMaxRoutes: 10,
        warmupColors: ['orange', 'yellow'],
        workingColors: ['purple'],
        projectColors: ['red'],
        recommendedMaxAttempts: 4,
        targetSummary: '7-10 rutas',
        guidance: 'Buen día para apretar.',
      });

      expect(plan.progressionAction).toBe('push');
      expect(getClimbingColorRole(plan, 'orange')).toBe('warmup');
      expect(getClimbingColorRole(plan, 'purple')).toBe('working');
      expect(getClimbingColorRole(plan, 'red')).toBe('project');
      expect(getClimbingColorRole(plan, 'black')).toBeNull();
      expect(getClimbingColorRole(null, 'red')).toBeNull();

      // Project takes precedence if a color overlaps
      expect(
        getClimbingColorRole(
          { warmupColors: ['yellow'], workingColors: ['yellow'], projectColors: ['yellow'] },
          'yellow'
        )
      ).toBe('project');

      let seq = 0;
      const warmups = buildWarmupClimbingRoutes(plan, () => `w-${++seq}`);
      expect(warmups).toEqual([
        {
          uid: 'w-1',
          colors: ['orange'],
          manualGradeInput: '',
          attempts: 1,
          isCompleted: false,
          notes: 'Calentamiento',
        },
        {
          uid: 'w-2',
          colors: ['yellow'],
          manualGradeInput: '',
          attempts: 1,
          isCompleted: false,
          notes: 'Calentamiento',
        },
      ]);
    });
  });

  describe('isLikelyWarmupSet', () => {
    it('detects ascending pyramid ramp-up sets and ignores working/warmup/non-weight sets', () => {
      const squatSets = [
        { setType: 'normal' as const, weightInput: '20', rirInput: '' },
        { setType: 'normal' as const, weightInput: '50', rirInput: '' },
        { setType: 'normal' as const, weightInput: '70', rirInput: '3' },
        { setType: 'normal' as const, weightInput: '90', rirInput: '1' },
      ];
      expect(isLikelyWarmupSet(squatSets, 0, 'weight')).toBe(true); // 20 <= 90 * 0.68
      expect(isLikelyWarmupSet(squatSets, 1, 'weight')).toBe(true); // 50 <= 90 * 0.68
      expect(isLikelyWarmupSet(squatSets, 2, 'weight')).toBe(false); // RIR 3 & 70 > 61.2
      expect(isLikelyWarmupSet(squatSets, 3, 'weight')).toBe(false); // top set

      const dbSets = [
        { setType: 'normal' as const, weightInput: '12.5', rirInput: '' },
        { setType: 'normal' as const, weightInput: '17.5', rirInput: '' },
        { setType: 'normal' as const, weightInput: '22.5', rirInput: '0' },
      ];
      expect(isLikelyWarmupSet(dbSets, 0, 'weight')).toBe(true); // 12.5 <= 22.5 * 0.68 (15.3)
      expect(isLikelyWarmupSet(dbSets, 1, 'weight')).toBe(false);

      // Does not trigger if already warmup, if RIR <= 3, or if loadMode is not weight
      expect(
        isLikelyWarmupSet(
          [
            { setType: 'warmup', weightInput: '20', rirInput: '' },
            { setType: 'normal', weightInput: '90', rirInput: '' },
          ],
          0,
          'weight'
        )
      ).toBe(false);
      expect(
        isLikelyWarmupSet(
          [
            { setType: 'normal', weightInput: '20', rirInput: '2' },
            { setType: 'normal', weightInput: '90', rirInput: '' },
          ],
          0,
          'weight'
        )
      ).toBe(false);
      expect(isLikelyWarmupSet(squatSets, 0, 'custom_number')).toBe(false);
    });
  });

  describe('active-workout-store', () => {
    const originalWindow = (globalThis as { window?: unknown }).window;

    afterEach(() => {
      resetActiveWorkoutDraftStoreForTests();
      if (originalWindow === undefined) {
        delete (globalThis as { window?: unknown }).window;
      } else {
        (globalThis as { window?: unknown }).window = originalWindow;
      }
    });

    function installMockStorage(initial: Record<string, string> = {}) {
      const store = new Map<string, string>(Object.entries(initial));
      const localStorage = {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v);
        },
        removeItem: (k: string) => {
          store.delete(k);
        },
      };
      (globalThis as { window: { localStorage: typeof localStorage } }).window = { localStorage };
      return store;
    }

    it('persists draft synchronously in localStorage and notifies subscribers before route change', () => {
      const storage = installMockStorage();
      let notifications = 0;
      const unsub = subscribeActiveWorkoutDraft(() => {
        notifications += 1;
      });

      const sampleDraft: ActiveWorkoutDraft = {
        sessionKind: 'strength',
        editingWorkoutId: null,
        routineId: 4,
        name: 'Empuje A',
        dateIso: '2026-12-11',
        startedAt: 1700000000,
        manualDurationInput: '',
        notes: 'Fuerte',
        preWorkout: true,
        blocks: [
          {
            exerciseId: 10,
            equipment: 'barbell',
            targetHint: '3 × 8-10 reps',
            defaultReps: 8,
            sets: [],
          },
        ],
        climbingRoutes: [],
      };

      setActiveWorkoutDraft(sampleDraft);
      expect(notifications).toBe(1);
      expect(getActiveWorkoutDraft()?.name).toBe('Empuje A');
      expect(storage.has(ACTIVE_DRAFT_KEY)).toBe(true);
      expect(loadDraft()?.preWorkout).toBe(true);

      setActiveWorkoutDraft(null);
      expect(notifications).toBe(2);
      expect(getActiveWorkoutDraft()).toBeNull();
      expect(storage.has(ACTIVE_DRAFT_KEY)).toBe(false);

      unsub();
    });

    it('parses valid climbingPlan and tacticalBriefing while rejecting malformed payloads', () => {
      expect(parseDraftClimbingPlan(null)).toBeNull();
      expect(parseDraftClimbingPlan({ progressionAction: 'invalid' })).toBeNull();
      expect(
        parseDraftClimbingPlan({
          progressionAction: 'hold',
          recommendedMinRoutes: 6,
          recommendedMaxRoutes: 8,
          warmupColors: ['green', 'invalid_color'],
          workingColors: ['yellow'],
          projectColors: ['purple'],
          recommendedMaxAttempts: 3,
          climbingMusclesFreshnessPct: 78,
          targetSummary: '6-8 rutas',
          guidance: 'Consolidar bloques.',
        })
      ).toEqual({
        progressionAction: 'hold',
        recommendedMinRoutes: 6,
        recommendedMaxRoutes: 8,
        warmupColors: ['green'],
        workingColors: ['yellow'],
        projectColors: ['purple'],
        recommendedMaxAttempts: 3,
        climbingMusclesFreshnessPct: 78,
        targetSummary: '6-8 rutas',
        guidance: 'Consolidar bloques.',
      });

      expect(parseDraftTacticalBriefing({ trafficLight: 'blue' })).toBeNull();
      expect(
        parseDraftTacticalBriefing({
          trafficLight: 'amber',
          trafficReason: 'Sueño corto',
          llmAdvice: {
            headline: 'Modera volumen',
            strategySummary: 'Mantén 1-2 reps en recámara.',
            warnings: ['Fatiga', 123],
            adjustments: ['Baja 1 serie'],
          },
        })
      ).toEqual({
        trafficLight: 'amber',
        trafficReason: 'Sueño corto',
        llmAdvice: {
          headline: 'Modera volumen',
          strategySummary: 'Mantén 1-2 reps en recámara.',
          warnings: ['Fatiga'],
          adjustments: ['Baja 1 serie'],
        },
      });
    });
  });

  describe('assisted load mode helpers', () => {
    it('formats assisted sets and builds initial sets preserving 0 kg (sin ayuda)', () => {
      expect(
        formatSetPerformance({ loadMode: 'assisted', weightKg: 20, reps: 10 })
      ).toBe('−20kg ayuda × 10');
      expect(
        formatSetPerformance({ loadMode: 'assisted', weightKg: 0, reps: 8 })
      ).toBe('Sin ayuda × 8');

      let seq = 0;
      const rows = buildInitialSetsForExercise({
        prevSets: [
          { setType: 'normal', weightKg: 25, reps: 12, rir: 2 },
          { setType: 'normal', weightKg: 0, reps: 8, rir: 1 },
        ],
        fallbackCount: 3,
        fallbackReps: 10,
        loadMode: 'assisted',
        suggestedTarget: { recommendedWeightKg: 0, recommendedReps: 8, recommendedRir: 2 },
        makeUid: () => `a-${++seq}`,
      });
      expect(rows[0]!.weightInput).toBe('25');
      expect(rows[1]!.weightInput).toBe('0');

      const withoutTarget = buildInitialSetsForExercise({
        prevSets: [{ setType: 'normal', weightKg: 0, reps: 8, rir: 1 }],
        fallbackCount: 2,
        fallbackReps: 8,
        loadMode: 'assisted',
        makeUid: () => `b-${++seq}`,
      });
      expect(withoutTarget[0]!.weightInput).toBe('0');
    });
  });
});
