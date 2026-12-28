import { describe, expect, it } from 'vitest';
import {
  getBannerWidgetMeta,
  getBuiltinDailyTagLabel,
  getClimbingColorLabel,
  getDiscomfortSeverityLabel,
  getDiscomfortZoneLabel,
  getMuscleGroupLabel,
  getMuscleSubgroupShortLabel,
  getRoutineAuditPresetMeta,
  getTagCategoryLabel,
} from '../src/client/i18n/domain-labels.js';
import {
  formatPace,
  formatSuggestedTargetSummary,
  getEquipmentLabel,
  getSetTypeMeta,
} from '../src/client/lib/fitness-constants.js';

describe('domain labels i18n helpers (client)', () => {
  it('traduce grupos, subgrupos, presets, escalada y molestias entre es y en', () => {
    expect(getMuscleGroupLabel('chest', 'es')).toBe('Pecho');
    expect(getMuscleGroupLabel('chest', 'en')).toBe('Chest');
    expect(getMuscleSubgroupShortLabel('hamstrings_curl', 'en')).toBe('Leg curl');
    expect(getRoutineAuditPresetMeta('balanced', 'en').label).toBe('Balanced');
    expect(getClimbingColorLabel('yellow', 'en')).toBe('Yellow');
    expect(getDiscomfortZoneLabel('lower_back', 'en')).toBe('Lower back');
    expect(getDiscomfortSeverityLabel(3, 'en')).toBe('High');
    expect(getTagCategoryLabel('stimulants_sleep', 'en')).toBe('Stimulants & sleep');
  });

  it('traduce tags builtin no renombrados y respeta renombres manuales del usuario', () => {
    expect(getBuiltinDailyTagLabel('cafeina_tarde', 'Cafeína tarde', true, 'es')).toBe('Cafeína tarde');
    expect(getBuiltinDailyTagLabel('cafeina_tarde', 'Cafeína tarde', true, 'en')).toBe('Late caffeine');
    expect(getBuiltinDailyTagLabel('te_tarde', 'Té tarde', true, 'es')).toBe('Té tarde');
    expect(getBuiltinDailyTagLabel('te_tarde', 'Té tarde', true, 'en')).toBe('Afternoon tea');
    // Renombre manual del usuario sobre un builtin -> respetar su texto
    expect(getBuiltinDailyTagLabel('cafeina_tarde', 'Café 17h', true, 'en')).toBe('Café 17h');
    // Tag custom -> respetar su texto
    expect(getBuiltinDailyTagLabel('mi_tag', 'Mi tag', false, 'en')).toBe('Mi tag');
  });

  it('expone metadatos localizados de los 17 widgets del banner', () => {
    expect(getBannerWidgetMeta('next_workout', 'en')).toMatchObject({
      title: 'Next routine',
      actionLabel: 'Start',
    });
    expect(getBannerWidgetMeta('climbing_summary', 'en').actionLabel).toBe('Climb');
    expect(getBannerWidgetMeta('week_goal', 'es').title).toBe('Objetivo semanal');
  });

  it('formatea ritmo con o sin unidad, sets y equipamiento por idioma', () => {
    expect(formatPace(300)).toBe('5:00 /km');
    expect(formatPace(300, { includeUnit: false })).toBe('5:00');
    expect(formatPace(null, { includeUnit: false })).toBe('—');
    expect(getSetTypeMeta('warmup', 'es').short).toBe('C');
    expect(getSetTypeMeta('warmup', 'en')).toMatchObject({ short: 'W', label: 'Warmup' });
    expect(getEquipmentLabel('dumbbell', 'en')).toBe('Dumbbell');
    expect(
      formatSuggestedTargetSummary({
        target: {
          recommendedWeightKg: 10,
          recommendedReps: 8,
          recommendedRir: 2,
          progressionAction: 'push',
          rationale: '',
          lastEquipment: null,
        },
        loadMode: 'assisted',
        loadUnit: null,
        locale: 'en',
      })
    ).toBe('−10kg assist × 8 · RIR 2');
  });
});
