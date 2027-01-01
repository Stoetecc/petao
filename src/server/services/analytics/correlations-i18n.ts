import { DEFAULT_TAG_BY_SLUG } from '../../../shared/checkins.js';
import { getLocalizedBuiltinTagLabel } from '../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../shared/i18n.js';
import type {
  CoachConditionedComparisonDTO,
  CoachCorrelationDTO,
  CoachPartialCorrelationDTO,
} from '../../../shared/types.js';

const DOMAIN_EN: Record<string, string> = {
  Actividad: 'Activity',
  Recuperación: 'Recovery',
  Entrenamiento: 'Training',
  Sueño: 'Sleep',
  Checkin: 'Check-in',
  'Check-in': 'Check-in',
  Bienestar: 'Wellbeing',
  Música: 'Music',
};

const CORRELATION_LABEL_EN: Record<string, string> = {
  active_to_hrv: 'Active minutes vs HRV',
  active_to_rhr: 'Active minutes vs resting HR',
  training_load_to_hrv: 'Training load vs HRV',
  training_load_to_rhr: 'Training load vs resting HR',
  sleep_to_hrv: 'Sleep duration vs HRV',
  deep_sleep_to_rhr: 'Deep sleep vs resting HR',
  deep_sleep_to_hrv: 'Deep sleep vs HRV',
  bedtime_to_hrv: 'Bedtime vs HRV',
  sleep_to_active: 'Sleep duration vs active minutes',
  sleep_to_rir: 'Sleep duration vs avg RIR',
  steps_to_sleep: 'Steps vs sleep duration',
  kcal_to_deep_sleep: 'Active calories vs deep sleep',
  energy_to_hrv: 'Perceived energy vs HRV',
  energy_to_sleep: 'Perceived energy vs sleep duration',
  stress_to_hrv: 'Perceived stress vs HRV',
  stress_to_sleep: 'Perceived stress vs sleep duration',
  presleep_arousal_to_hrv: 'Pre-sleep music arousal vs HRV',
  presleep_energy_to_deep_sleep: 'Pre-sleep music energy vs deep sleep',
  presleep_bpm_to_rhr: 'Pre-sleep music BPM vs resting HR',
  presleep_silence_to_hrv: 'Pre-sleep silence vs HRV',
  presleep_calm_to_hrv: 'Calm music share vs HRV',
  workout_music_energy_to_rir: 'Workout music energy vs avg RIR',
};

const PARTIAL_META_EN: Record<
  string,
  { label: string; controlLabel: string }
> = {
  preworkout_to_sleep_ctrl_hour: {
    label: 'Pre-workout vs sleep duration (controlling for hour)',
    controlLabel: 'workout hour',
  },
  preworkout_to_deep_ctrl_hour: {
    label: 'Pre-workout vs deep sleep % (controlling for hour)',
    controlLabel: 'workout hour',
  },
  afternoon_stimulant_to_sleep_ctrl_hour: {
    label: 'Afternoon stimulants vs sleep duration (controlling for hour)',
    controlLabel: 'workout hour',
  },
  afternoon_stimulant_to_deep_ctrl_hour: {
    label: 'Afternoon stimulants vs deep sleep % (controlling for hour)',
    controlLabel: 'workout hour',
  },
  training_load_to_hrv_ctrl_sleep: {
    label: 'Training load vs HRV +24h (controlling for sleep)',
    controlLabel: 'sleep duration',
  },
  sleep_to_hrv_ctrl_load: {
    label: 'Sleep duration vs HRV (controlling for load)',
    controlLabel: 'training load',
  },
  bedtime_to_hrv_ctrl_duration: {
    label: 'Bedtime vs HRV (controlling for sleep duration)',
    controlLabel: 'sleep duration',
  },
  active_to_rhr_ctrl_sleep: {
    label: 'Active minutes vs resting HR (controlling for sleep)',
    controlLabel: 'sleep duration',
  },
};

export function localizeLagTag(lagDays: number, locale: AppLocale): string {
  if (lagDays === 0) return locale === 'en' ? 'same day' : 'mismo día';
  return `+${lagDays}d`;
}

export function localizeCorrelationDto(
  dto: CoachCorrelationDTO,
  locale: AppLocale
): CoachCorrelationDTO {
  if (locale !== 'en') return dto;
  const labelBase = CORRELATION_LABEL_EN[dto.id];
  return {
    ...dto,
    label: labelBase ? `${labelBase} (${localizeLagTag(dto.lagDays, 'en')})` : dto.label,
    domainA: DOMAIN_EN[dto.domainA] ?? dto.domainA,
    domainB: DOMAIN_EN[dto.domainB] ?? dto.domainB,
  };
}

export function localizePartialCorrelationDto(
  dto: CoachPartialCorrelationDTO,
  locale: AppLocale
): CoachPartialCorrelationDTO {
  if (locale !== 'en') return dto;
  const meta = PARTIAL_META_EN[dto.id];
  const controlLabel = meta?.controlLabel ?? dto.controlLabel;
  return {
    ...dto,
    label: meta?.label ?? dto.label,
    controlLabel,
    domainA: DOMAIN_EN[dto.domainA] ?? dto.domainA,
    domainB: DOMAIN_EN[dto.domainB] ?? dto.domainB,
    interpretation: `Controlling for ${controlLabel}, the observed association shifts from raw rho ${dto.rawRho} to partial rho ${dto.partialRho}.`,
  };
}

function resolveTagDisplayLabel(
  slug: string,
  tagLabels?: Record<string, string>
): string {
  const raw = tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
  return getLocalizedBuiltinTagLabel(slug, raw, 'en');
}

export function localizeConditionedComparisonDto(
  dto: CoachConditionedComparisonDTO,
  locale: AppLocale,
  tagLabels?: Record<string, string>
): CoachConditionedComparisonDTO {
  if (locale !== 'en') return dto;
  const absDelta = Math.abs(dto.delta);
  const signedDelta = dto.delta > 0 ? `+${dto.delta}` : `${dto.delta}`;

  const tagMatch = dto.id.match(/^tag_(.+)_(hrv|rhr|sleep|deep_pct|rir|bedtime)$/);
  if (tagMatch) {
    const slug = tagMatch[1]!;
    const metric = tagMatch[2]!;
    const tagName = resolveTagDisplayLabel(slug, tagLabels);
    const metricEnMap: Record<string, { title: string; metricLabel: string; unit: string; interp: string }> = {
      hrv: {
        title: `HRV after "${tagName}"`,
        metricLabel: 'HRV',
        unit: 'ms',
        interp:
          dto.delta < 0
            ? `After days with "${tagName}", HRV drops by ${absDelta} ms on average.`
            : dto.delta > 0
              ? `After days with "${tagName}", HRV rises by +${dto.delta} ms on average.`
              : `No notable HRV shift after days with "${tagName}".`,
      },
      rhr: {
        title: `Resting HR after "${tagName}"`,
        metricLabel: 'Resting HR',
        unit: 'bpm',
        interp:
          dto.delta > 0
            ? `After days with "${tagName}", resting HR rises by +${dto.delta} bpm.`
            : dto.delta < 0
              ? `After days with "${tagName}", resting HR drops by ${absDelta} bpm.`
              : `Resting HR stays stable after days with "${tagName}".`,
      },
      sleep: {
        title: `Sleep duration after "${tagName}"`,
        metricLabel: 'Sleep duration',
        unit: 'min',
        interp:
          dto.delta < 0
            ? `On days with "${tagName}", you sleep ${absDelta} min less.`
            : dto.delta > 0
              ? `On days with "${tagName}", you sleep +${dto.delta} min more.`
              : `Sleep duration stays stable on days with "${tagName}".`,
      },
      deep_pct: {
        title: `Deep sleep % after "${tagName}"`,
        metricLabel: 'Deep sleep %',
        unit: '%',
        interp: `Difference of ${signedDelta} pp in deep sleep share on days with "${tagName}".`,
      },
      rir: {
        title: `Workout RIR after "${tagName}"`,
        metricLabel: 'Avg RIR',
        unit: 'RIR',
        interp: `Difference of ${signedDelta} RIR on days with "${tagName}".`,
      },
      bedtime: {
        title: `Bedtime with "${tagName}"`,
        metricLabel: 'Bedtime shift',
        unit: 'min',
        interp:
          dto.delta > 0
            ? `On days with "${tagName}", bedtime shifts ${dto.delta} min later.`
            : `On days with "${tagName}", bedtime stays ${absDelta} min earlier/unchanged.`,
      },
    };
    const m = metricEnMap[metric]!;
    return {
      ...dto,
      title: m.title,
      conditionALabel: `With ${tagName}`,
      conditionBLabel: `Without ${tagName}`,
      metricLabel: m.metricLabel,
      unit: m.unit,
      interpretation: m.interp,
    };
  }

  switch (dto.id) {
    case 'post_load_hrv_24h':
      return {
        ...dto,
        title: 'HRV at +24h: High load vs Rest',
        conditionALabel: 'High-load day',
        conditionBLabel: 'Rest day',
        metricLabel: 'HRV (+24h)',
        interpretation:
          dto.delta < 0
            ? `The day after high-load training, HRV drops by ${absDelta} ms on average (${dto.meanA} vs ${dto.meanB} ms).`
            : `After high-load training, HRV holds steady or improves (${signedDelta} ms vs rest days).`,
      };
    case 'post_load_rhr_24h':
      return {
        ...dto,
        title: 'Resting HR at +24h: High load vs Rest',
        conditionALabel: 'High-load day',
        conditionBLabel: 'Rest day',
        metricLabel: 'Resting HR (+24h)',
        unit: 'bpm',
        interpretation:
          dto.delta > 0
            ? `The day after high-load training, resting HR rises by +${dto.delta} bpm (${dto.meanA} vs ${dto.meanB} bpm).`
            : `Resting HR shows no clear increase after high-load sessions (${signedDelta} bpm).`,
      };
    case 'post_load_hrv_48h':
      return {
        ...dto,
        title: 'HRV at +48h: High load vs Rest',
        conditionALabel: 'High-load day',
        conditionBLabel: 'Rest day',
        metricLabel: 'HRV (+48h)',
        interpretation:
          dto.delta < 0
            ? `At 48h post high-load training, HRV remains ${absDelta} ms below rest days.`
            : `At 48h post high-load training, HRV has recovered (${signedDelta} ms vs rest).`,
      };
    case 'preworkout_sleep_duration':
      return {
        ...dto,
        title: 'Sleep duration: Pre-workout vs No pre-workout',
        conditionALabel: 'With pre-workout',
        conditionBLabel: 'Without pre-workout',
        metricLabel: 'Sleep that night',
        interpretation:
          dto.delta < 0
            ? `With pre-workout, you sleep ${absDelta} min less on average.`
            : `No reduction in total sleep on pre-workout days (${signedDelta} min).`,
      };
    case 'preworkout_deep_pct':
      return {
        ...dto,
        title: 'Deep sleep %: Pre-workout vs No pre-workout',
        conditionALabel: 'With pre-workout',
        conditionBLabel: 'Without pre-workout',
        metricLabel: 'Deep sleep %',
        interpretation:
          dto.delta < 0
            ? `With pre-workout, deep sleep share drops by ${absDelta} pp.`
            : `Deep sleep share remains stable with pre-workout (${signedDelta} pp).`,
      };
    case 'preworkout_bedtime':
      return {
        ...dto,
        title: 'Bedtime: Pre-workout vs No pre-workout',
        conditionALabel: 'With pre-workout',
        conditionBLabel: 'Without pre-workout',
        metricLabel: 'Bedtime shift',
        interpretation:
          dto.delta > 0
            ? `On pre-workout days, you go to bed ${dto.delta} min later on average.`
            : `Bedtime does not shift later on pre-workout days (${signedDelta} min).`,
      };
    case 'sleep_goal_next_hrv':
      return {
        ...dto,
        title: 'Next-day HRV: Meeting sleep goal vs Short sleep',
        conditionALabel: 'Met sleep goal',
        conditionBLabel: 'Short sleep',
        metricLabel: 'Next-day HRV',
        interpretation:
          dto.delta > 0
            ? `Meeting your sleep goal lifts next-day HRV by +${dto.delta} ms.`
            : `Minimal next-day HRV difference (${signedDelta} ms).`,
      };
    case 'sleep_debt_workout_rir':
      return {
        ...dto,
        title: 'Workout RIR: High sleep debt vs Well rested',
        conditionALabel: 'High sleep debt',
        conditionBLabel: 'Low sleep debt',
        metricLabel: 'Avg RIR',
        interpretation:
          dto.delta < 0
            ? `With high sleep debt, average RIR drops by ${absDelta} reps in reserve.`
            : `Average RIR stays steady (${signedDelta}) despite sleep debt.`,
      };
    case 'bedtime_regularity_hrv':
      return {
        ...dto,
        title: 'HRV: Consistent bedtime vs Late bedtime',
        conditionALabel: 'Consistent bedtime',
        conditionBLabel: 'Late bedtime',
        metricLabel: 'HRV',
        interpretation:
          dto.delta > 0
            ? `A consistent bedtime is linked to +${dto.delta} ms higher HRV.`
            : `Small HRV difference by bedtime timing (${signedDelta} ms).`,
      };
    case 'perceived_stress_hrv':
      return {
        ...dto,
        title: 'HRV after high stress (>= 4/5) vs low (<= 2/5)',
        conditionALabel: 'Perceived stress >= 4',
        conditionBLabel: 'Perceived stress <= 2',
        metricLabel: 'Next-day HRV',
        interpretation:
          dto.delta < 0
            ? `After high perceived stress days, HRV drops by ${absDelta} ms.`
            : `HRV stays steady (${signedDelta} ms) after high stress days.`,
      };
    case 'perceived_stress_sleep':
      return {
        ...dto,
        title: 'Sleep duration after high stress (>= 4/5) vs low (<= 2/5)',
        conditionALabel: 'Perceived stress >= 4',
        conditionBLabel: 'Perceived stress <= 2',
        metricLabel: 'Sleep that night',
        interpretation:
          dto.delta < 0
            ? `With high perceived stress you sleep ${absDelta} min less that night.`
            : `Sleep duration holds steady (${signedDelta} min) on high stress days.`,
      };
    default:
      return dto;
  }
}
