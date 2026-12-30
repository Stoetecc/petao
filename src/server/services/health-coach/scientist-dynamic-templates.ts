import {
  AFTERNOON_STIMULANT_TAG_SLUGS,
  BEDTIME_SENSITIVE_TAG_SLUGS,
  DEFAULT_TAG_BY_SLUG,
  POSITIVE_RECOVERY_TAG_SLUGS,
} from '../../../shared/checkins.js';
import type { CoachRuleMetric } from '../../../shared/types.js';
import type { DayFeatureVector } from '../analytics/correlations.js';
import type { DiscoveryTemplate } from './scientist-templates.js';

export function buildDynamicTagDiscoveryTemplates(
  dayMap: Map<string, DayFeatureVector>,
  tagLabels?: Record<string, string>
): DiscoveryTemplate[] {
  const tagCounts = new Map<string, number>();
  for (const d of dayMap.values()) {
    if (!d.hasCheckin) continue;
    for (const slug of d.tags) {
      if (slug === 'pre_workout') continue;
      tagCounts.set(slug, (tagCounts.get(slug) ?? 0) + 1);
    }
  }

  const templates: DiscoveryTemplate[] = [];
  for (const [slug, count] of [...tagCounts.entries()].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (count < 6) continue;
    const label = tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
    const metricKey: CoachRuleMetric = `tag:${slug}`;
    const builtin = DEFAULT_TAG_BY_SLUG[slug];
    const isPositiveKnown =
      (POSITIVE_RECOVERY_TAG_SLUGS as readonly string[]).includes(slug) ||
      builtin?.expectedEffect === 'positive';
    const isCustomOrNeutral = !builtin || builtin.expectedEffect === 'neutral';

    if (!isPositiveKnown || isCustomOrNeutral) {
      templates.push(
        {
          family: `tag_${slug}_hrv`,
          domain: 'assimilation',
          title: `"${label}" reduce HRV (+1d)`,
          text: `Los días marcados con "${label}" se asocian con menor HRV al día siguiente.`,
          metrics: [metricKey, 'hrvMs'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_rhr`,
          domain: 'assimilation',
          title: `"${label}" eleva FC reposo (+1d)`,
          text: `Los días marcados con "${label}" elevan la FC en reposo al día siguiente.`,
          metrics: [metricKey, 'restingHrBpm'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'restingHrBpm', lagDays: 1, expectedDirection: 'up' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_readiness_48h`,
          domain: 'assimilation',
          title: `"${label}" reduce Readiness (+2d)`,
          text: `Los días marcados con "${label}" se asocian con menor Readiness a las 48 h.`,
          metrics: [metricKey, 'readinessScore'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_sleep`,
          domain: 'sleep_autonomic',
          title: `"${label}" recorta el sueño nocturno`,
          text: `Los días marcados con "${label}" acortan el sueño de esa noche.`,
          metrics: [metricKey, 'sleepMinutes'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_deep_sleep`,
          domain: 'sleep_autonomic',
          title: `"${label}" reduce el sueño profundo`,
          text: `Los días marcados con "${label}" reducen el % de sueño profundo esa noche.`,
          metrics: [metricKey, 'sleepDeepPct'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepDeepPct', lagDays: 1, expectedDirection: 'down' },
            minSamplesPerGroup: 6,
          },
        }
      );
    }

    if (isPositiveKnown || isCustomOrNeutral) {
      templates.push(
        {
          family: `tag_${slug}_hrv`,
          domain: 'assimilation',
          title: `"${label}" mejora la HRV (+1d)`,
          text: `Los días marcados con "${label}" se asocian con mayor HRV al día siguiente.`,
          metrics: [metricKey, 'hrvMs'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'up' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_readiness_48h`,
          domain: 'assimilation',
          title: `"${label}" mejora Readiness (+2d)`,
          text: `Los días marcados con "${label}" se asocian con mayor Readiness a las 48 h.`,
          metrics: [metricKey, 'readinessScore'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'up' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_deep_sleep`,
          domain: 'sleep_autonomic',
          title: `"${label}" mejora el sueño profundo`,
          text: `Los días marcados con "${label}" elevan el % de sueño profundo esa noche.`,
          metrics: [metricKey, 'sleepDeepPct'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'sleepDeepPct', lagDays: 1, expectedDirection: 'up' },
            minSamplesPerGroup: 6,
          },
        }
      );
    }

    if ((BEDTIME_SENSITIVE_TAG_SLUGS as readonly string[]).includes(slug)) {
      templates.push({
        family: `tag_${slug}_bedtime`,
        domain: 'sleep_autonomic',
        title: `"${label}" retrasa la hora de acostarse`,
        text: `Los días marcados con "${label}" retrasan tu hora de acostarse esa noche.`,
        metrics: [metricKey, 'bedtimeShifted'],
        rule: {
          condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
          outcome: { metric: 'bedtimeShifted', lagDays: 1, expectedDirection: 'up' },
          minSamplesPerGroup: 6,
        },
      });
    }

    if ((AFTERNOON_STIMULANT_TAG_SLUGS as readonly string[]).includes(slug)) {
      templates.push(
        {
          family: `tag_${slug}_rir`,
          domain: 'strength_volume',
          title: `"${label}" mejora el margen (RIR) en entreno`,
          text: `Los días marcados con "${label}" se asocian con mayor RIR medio al entrenar.`,
          metrics: [metricKey, 'workoutAvgRir'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'up' },
            minSamplesPerGroup: 6,
          },
        },
        {
          family: `tag_${slug}_rir`,
          domain: 'strength_volume',
          title: `"${label}" reduce el margen (RIR) en entreno`,
          text: `Los días marcados con "${label}" se asocian con menor RIR medio al entrenar.`,
          metrics: [metricKey, 'workoutAvgRir'],
          rule: {
            condition: { metric: metricKey, op: 'eq', ref: 'value', value: 1 },
            filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
            outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
            minSamplesPerGroup: 6,
          },
        }
      );
    }
  }
  return templates;
}
