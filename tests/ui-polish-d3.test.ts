import { describe, expect, it } from 'vitest';
import { twMerge } from 'tailwind-merge';
import { shouldCloseDatePopoverOnResize } from '../src/client/components/DateInput.js';
import { splitTextWithUnmatched } from '../src/client/components/health-coach/CoachPanel.js';
import { resetFitnessViewPreferencesState } from '../src/client/components/fitness/useFitnessOverview.js';
import {
  computeLiveStrengthStats,
  resolveNumericWeightInput,
  type DraftSetRow,
} from '../src/client/lib/active-workout.js';

function makeSet(overrides: Partial<DraftSetRow> = {}): DraftSetRow {
  return {
    uid: 'set-1',
    setType: 'normal',
    weightInput: '20',
    loadLabel: null,
    repsInput: '10',
    rirInput: '2',
    isCompleted: true,
    ...overrides,
  };
}

describe('Auditoría D3 — Pulido UI', () => {
  describe('computeLiveStrengthStats (AUD-073)', () => {
    it('multiplica por 2 el volumen en vivo para ejercicios con equipamiento dumbbell', () => {
      const exerciseMap = new Map([
        [1, { loadMode: 'weight' as const, equipment: 'dumbbell' as const }],
        [2, { loadMode: 'weight' as const, equipment: 'barbell' as const }],
        [3, { loadMode: 'assisted' as const, equipment: 'machine' as const }],
        [4, { loadMode: 'bodyweight' as const, equipment: null }],
      ]);

      const stats = computeLiveStrengthStats(
        [
          {
            exerciseId: 1,
            equipment: null,
            sets: [makeSet({ weightInput: '20', repsInput: '10', isCompleted: true })],
          },
          {
            exerciseId: 2,
            equipment: null,
            sets: [
              makeSet({ weightInput: '80', repsInput: '5', isCompleted: true }),
              makeSet({ weightInput: '90', repsInput: '5', isCompleted: false }),
            ],
          },
          {
            exerciseId: 3,
            equipment: null,
            sets: [makeSet({ weightInput: '35', repsInput: '8', isCompleted: true })],
          },
          {
            exerciseId: 4,
            equipment: null,
            sets: [makeSet({ weightInput: '', repsInput: '12', isCompleted: true })],
          },
        ],
        exerciseMap
      );

      expect(stats.totalSetsCount).toBe(5);
      expect(stats.completedSetsCount).toBe(4);
      // 20 * 2 * 10 (mancuernas) + 80 * 1 * 5 (barra) = 400 + 400 = 800
      expect(stats.liveVolumeKg).toBe(800);
    });

    it('respeta la sobreescritura de equipamiento del bloque frente al ejercicio base', () => {
      const exerciseMap = new Map([
        [10, { loadMode: 'weight' as const, equipment: null }],
      ]);

      const stats = computeLiveStrengthStats(
        [
          {
            exerciseId: 10,
            equipment: 'dumbbell',
            sets: [makeSet({ weightInput: '15', repsInput: '8', isCompleted: true })],
          },
          {
            exerciseId: 10,
            equipment: 'machine',
            sets: [makeSet({ weightInput: '50', repsInput: '10', isCompleted: true })],
          },
        ],
        exerciseMap
      );

      // 15 * 2 * 8 + 50 * 1 * 10 = 240 + 500 = 740
      expect(stats.liveVolumeKg).toBe(740);
    });
  });

  describe('resolveNumericWeightInput (AUD-073)', () => {
    it('incluye loadMode assisted y permite 0 kg en asistidos pero no en weight', () => {
      expect(resolveNumericWeightInput(0, 'assisted')).toBe('0');
      expect(resolveNumericWeightInput(25.5, 'assisted')).toBe('25.5');
      expect(resolveNumericWeightInput(0, 'weight')).toBe('');
      expect(resolveNumericWeightInput(60, 'weight')).toBe('60');
      expect(resolveNumericWeightInput(12, 'custom_number')).toBe('12');
      expect(resolveNumericWeightInput(30, 'bodyweight')).toBe('');
      expect(resolveNumericWeightInput(30, 'options')).toBe('');
    });
  });

  describe('shouldCloseDatePopoverOnResize (AUD-072)', () => {
    it('no cierra el popover cuando solo cambia la altura (teclado móvil o barra URL)', () => {
      expect(shouldCloseDatePopoverOnResize(390, 390)).toBe(false);
      expect(shouldCloseDatePopoverOnResize(390, 412)).toBe(false);
    });

    it('cierra el popover cuando cambia significativamente el ancho del viewport', () => {
      expect(shouldCloseDatePopoverOnResize(390, 844)).toBe(true);
      expect(shouldCloseDatePopoverOnResize(1280, 768)).toBe(true);
    });
  });

  describe('splitTextWithUnmatched (AUD-075)', () => {
    it('resalta tokens aislados pero nunca subraya subcadenas dentro de otros números o porcentajes', () => {
      const parts = splitTextWithUnmatched(
        'Hiciste 5 series con 8 kg, subiendo un 85% frente a 15 series en 2025 (media 8,5 y 12.4).',
        ['5', '8', '12']
      );
      const highlighted = parts.filter((p) => p.isUnmatched).map((p) => p.text);

      expect(highlighted).toEqual(['5', '8']);
      expect(parts.map((p) => p.text).join('')).toBe(
        'Hiciste 5 series con 8 kg, subiendo un 85% frente a 15 series en 2025 (media 8,5 y 12.4).'
      );
    });

    it('no marca subcadenas dentro de identificadores alfanuméricos', () => {
      const parts = splitTextWithUnmatched('RIR2 vs 2 sesiones y v25', ['2']);
      const highlighted = parts.filter((p) => p.isUnmatched).map((p) => p.text);

      expect(highlighted).toEqual(['2']);
    });
  });

  describe('ModalDialog twMerge y reset de viewPrefs', () => {
    it('twMerge permite que max-w-3xl/max-w-4xl prevalezcan sobre max-w-none y resetFitnessViewPreferencesState existe', () => {
      const merged = twMerge('p-0 max-w-none max-h-none m-auto', 'max-w-4xl');
      expect(merged.split(/\s+/)).toContain('max-w-4xl');
      expect(merged.split(/\s+/)).not.toContain('max-w-none');
      expect(typeof resetFitnessViewPreferencesState).toBe('function');
      resetFitnessViewPreferencesState();
    });
  });
});
