import { DEFAULT_TAG_BY_SLUG } from '../../../shared/checkins.js';
import { getLocalizedBuiltinTagLabel } from '../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../shared/i18n.js';
import type {
  CoachHypothesisDTO,
  CoachHypothesisEvalDTO,
  CoachHypothesisRuleDTO,
  CoachPlaybookEntryDTO,
} from '../../../shared/types.js';
import { getRuleCanonicalKey } from './scientist/cycle-and-discovery.js';
import { DISCOVERY_CANDIDATE_TEMPLATES } from './scientist-templates.js';

const TEMPLATE_EN_BY_SPANISH_TITLE: Record<string, { title: string; text: string }> = {
  'Déficit agudo de sueño reduce HRV': {
    title: 'Acute sleep deficit lowers HRV',
    text: 'Sleeping more than 60 min below your goal lowers HRV upon waking.',
  },
  'Déficit agudo de sueño reduce HRV al día siguiente': {
    title: 'Acute sleep deficit lowers next-day HRV',
    text: 'Sleeping more than 60 min below your goal lowers HRV the following day.',
  },
  'Déficit agudo de sueño eleva FC reposo': {
    title: 'Acute sleep deficit raises resting HR',
    text: 'Sleeping more than 60 min below your goal raises resting HR upon waking.',
  },
  'Déficit agudo de sueño eleva FC reposo (+1d)': {
    title: 'Acute sleep deficit raises resting HR (+1d)',
    text: 'Sleeping more than 60 min below your goal raises resting HR the following day.',
  },
  'Acostarse tarde recorta el sueño total': {
    title: 'Late bedtime cuts total sleep',
    text: 'Going to bed more than 30 min after your median reduces total sleep duration.',
  },
  'Acostarse tarde deprime la HRV': {
    title: 'Late bedtime suppresses HRV',
    text: 'Going to bed more than 30 min after your median lowers HRV upon waking.',
  },
  'Acostarse tarde eleva la FC reposo': {
    title: 'Late bedtime raises resting HR',
    text: 'Going to bed more than 30 min after your median raises resting HR.',
  },
  'Deuda de sueño 7d alta reduce HRV': {
    title: 'High 7d sleep debt lowers HRV',
    text: 'Accumulating at least 180 min of 7-day sleep debt is associated with lower HRV.',
  },
  'Deuda de sueño 7d alta eleva FC reposo': {
    title: 'High 7d sleep debt raises resting HR',
    text: 'Accumulating at least 180 min of 7-day sleep debt raises resting HR.',
  },
  'Cumplir objetivo de sueño eleva Readiness (+1d)': {
    title: 'Meeting sleep goal boosts Readiness (+1d)',
    text: 'Sleeping at least your daily goal improves Readiness the next day.',
  },
  'Bajo % de sueño profundo eleva FC reposo': {
    title: 'Low deep sleep % raises resting HR',
    text: 'Nights with deep sleep % below your median show higher resting HR.',
  },
  'Mayor % de sueño profundo mejora HRV': {
    title: 'Higher deep sleep % improves HRV',
    text: 'Exceeding your median deep sleep % is associated with higher HRV.',
  },
  'Pre-entreno recorta el sueño nocturno': {
    title: 'Pre-workout cuts overnight sleep',
    text: 'Days taking pre-workout shorten that night’s sleep.',
  },
  'Pre-entreno de tarde recorta el sueño': {
    title: 'Afternoon pre-workout cuts sleep',
    text: 'Taking pre-workout at or after 16:00 reduces that night’s sleep duration.',
  },
  'Carga alta de entreno deprime HRV (+1d)': {
    title: 'High training load suppresses HRV (+1d)',
    text: 'Exceeding your median training load lowers next-morning HRV.',
  },
  'Carga alta de entreno deprime HRV (+2d)': {
    title: 'High training load suppresses HRV (+2d)',
    text: 'Exceeding your median training load lowers HRV 2 days later.',
  },
  'Carga alta de entreno eleva FC reposo (+1d)': {
    title: 'High training load raises resting HR (+1d)',
    text: 'Exceeding your median training load raises next-day resting HR.',
  },
  'Carga alta de entreno eleva FC reposo (+2d)': {
    title: 'High training load raises resting HR (+2d)',
    text: 'Exceeding your median training load raises resting HR 2 days later.',
  },
  'Carga alta de entreno reduce Readiness (+1d)': {
    title: 'High training load lowers Readiness (+1d)',
    text: 'Exceeding your median training load lowers Readiness the next day.',
  },
  'Carga alta de entreno reduce Readiness (+2d)': {
    title: 'High training load lowers Readiness (+2d)',
    text: 'Exceeding your median training load lowers Readiness at 48 h.',
  },
  'Entrenar fuerza o escalada alarga el sueño': {
    title: 'Strength or climbing extends sleep',
    text: 'Days with strength or climbing training favor longer sleep that night.',
  },
  'Entrenar fuerza o escalada aumenta sueño profundo': {
    title: 'Strength or climbing boosts deep sleep',
    text: 'Days with strength or climbing training raise deep sleep % that night.',
  },
  'ACWR elevado (>= 1.25) reduce HRV': {
    title: 'High ACWR (>= 1.25) lowers HRV',
    text: 'When ACWR reaches 1.25 or higher, HRV tends to drop vs controlled load days.',
  },
  'ACWR elevado (>= 1.25) reduce HRV (+1d)': {
    title: 'High ACWR (>= 1.25) lowers HRV (+1d)',
    text: 'An ACWR of 1.25 or higher is associated with lower HRV the next day.',
  },
  'ACWR elevado (>= 1.25) eleva FC reposo': {
    title: 'High ACWR (>= 1.25) raises resting HR',
    text: 'When ACWR reaches 1.25 or higher, resting HR rises vs stable load days.',
  },
  'ACWR elevado (>= 1.25) eleva FC reposo (+1d)': {
    title: 'High ACWR (>= 1.25) raises resting HR (+1d)',
    text: 'An ACWR of 1.25 or higher raises resting HR the next day.',
  },
  'ACWR elevado (>= 1.25) reduce Readiness (+1d)': {
    title: 'High ACWR (>= 1.25) lowers Readiness (+1d)',
    text: 'An ACWR of 1.25 or higher lowers your Readiness the next day.',
  },
  'ACWR elevado (>= 1.25) reduce Readiness (+2d)': {
    title: 'High ACWR (>= 1.25) lowers Readiness (+2d)',
    text: 'An ACWR of 1.25 or higher lowers your Readiness at 48 h.',
  },
  'Escalar reduce Readiness al día siguiente (+1d)': {
    title: 'Climbing lowers next-day Readiness (+1d)',
    text: 'After a climbing session your Readiness drops the next day.',
  },
  'Escalar reduce Readiness a las 48 h (+2d)': {
    title: 'Climbing lowers Readiness at 48 h (+2d)',
    text: 'After a climbing session your Readiness stays below baseline at 48 h.',
  },
  'Pico de minutos activos reduce HRV (+1d)': {
    title: 'Active minutes spike lowers HRV (+1d)',
    text: 'Exceeding your median daily active minutes by 20+ lowers next-day HRV.',
  },
  'Pico de minutos activos eleva FC reposo (+1d)': {
    title: 'Active minutes spike raises resting HR (+1d)',
    text: 'Exceeding your median daily active minutes by 20+ raises next-day resting HR.',
  },
  'Dormir poco recorta el RIR en sesión': {
    title: 'Short sleep lowers workout RIR',
    text: 'Training after sleeping >45 min below goal reduces your average session RIR.',
  },
  'Escalar en 48h previas penaliza el tirón': {
    title: 'Climbing in prior 48h hurts pulling',
    text: 'Climbing in the prior 48 h reduces average RIR in pull workouts.',
  },
  'Entrenar tarde (>=20h) recorta el sueño': {
    title: 'Late workout (>=20:00) cuts sleep',
    text: 'Starting a workout at 20:00 or later reduces that night’s sleep.',
  },
  'Entrenar tarde (>=20h) reduce HRV siguiente': {
    title: 'Late workout (>=20:00) lowers next-day HRV',
    text: 'Starting a workout at 20:00 or later suppresses next-day HRV.',
  },
  'Entrenar tarde (>=20h) reduce Readiness (+1d)': {
    title: 'Late workout (>=20:00) lowers Readiness (+1d)',
    text: 'Starting a workout at 20:00 or later lowers next-day Readiness.',
  },
  'Cumplir objetivo de pasos mejora el sueño': {
    title: 'Hitting step goal improves sleep',
    text: 'Reaching your daily step goal is associated with longer sleep that night.',
  },
  'Cumplir objetivo de pasos mejora sueño profundo': {
    title: 'Hitting step goal boosts deep sleep',
    text: 'Reaching your daily step goal raises deep sleep % that night.',
  },
  'Estrés percibido alto (≥4) reduce HRV (+1d)': {
    title: 'High perceived stress (>=4) lowers HRV (+1d)',
    text: 'Days with high perceived stress (>= 4/5) suppress next-day HRV.',
  },
  'Estrés percibido alto (≥4) recorta el sueño': {
    title: 'High perceived stress (>=4) cuts sleep',
    text: 'Days with high perceived stress (>= 4/5) reduce that night’s sleep duration.',
  },
  'Energía percibida baja (≤2) reduce el RIR': {
    title: 'Low perceived energy (<=2) lowers RIR',
    text: 'Training with low perceived energy (<= 2/5) reduces average session RIR.',
  },
};

const TEMPLATE_EN_BY_RULE_KEY = new Map<string, { title: string; text: string }>();
for (const tpl of DISCOVERY_CANDIDATE_TEMPLATES) {
  const en = TEMPLATE_EN_BY_SPANISH_TITLE[tpl.title];
  if (en) {
    TEMPLATE_EN_BY_RULE_KEY.set(getRuleCanonicalKey(tpl.rule), en);
  }
}

const OUTCOME_METRIC_EN: Record<string, string> = {
  hrvMs: 'HRV',
  restingHrBpm: 'resting HR',
  sleepMinutes: 'sleep duration',
  sleepDeepPct: 'deep sleep %',
  readinessScore: 'Readiness',
  workoutAvgRir: 'avg RIR',
  bedtimeShifted: 'bedtime',
};

function buildDynamicTagEnglishCopy(
  rule: CoachHypothesisRuleDTO | null,
  tagLabels?: Record<string, string>
): { title: string; text: string } | null {
  if (!rule || !rule.condition.metric.startsWith('tag:')) return null;
  const slug = rule.condition.metric.slice(4);
  const rawLabel = tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug;
  const tagName = getLocalizedBuiltinTagLabel(slug, rawLabel, 'en');
  const outcomeName = OUTCOME_METRIC_EN[rule.outcome.metric] ?? rule.outcome.metric;
  const dirVerb = rule.outcome.expectedDirection === 'up' ? 'raises' : 'lowers';
  const lagSuffix = rule.outcome.lagDays === 0 ? '' : ` (+${rule.outcome.lagDays}d)`;
  return {
    title: `"${tagName}" ${dirVerb} ${outcomeName}${lagSuffix}`,
    text: `Days tagged with "${tagName}" are associated with ${rule.outcome.expectedDirection === 'up' ? 'higher' : 'lower'} ${outcomeName}${rule.outcome.lagDays === 0 ? '' : ` ${rule.outcome.lagDays} day(s) later`}.`,
  };
}

export function formatHypothesisEvalSummaryEn(ev: CoachHypothesisEvalDTO): string {
  const deltaSign = ev.delta != null && ev.delta > 0 ? `+${ev.delta}` : `${ev.delta ?? '—'}`;
  const dStr = ev.cliffsDelta != null ? `, Cliff's d=${ev.cliffsDelta}` : '';
  const verdictEn =
    ev.verdict === 'confirmed'
      ? 'Confirmed'
      : ev.verdict === 'refuted'
        ? 'Refuted'
        : 'Inconclusive';
  return `${verdictEn} (nA=${ev.nA}, nB=${ev.nB}, Δ=${deltaSign}${dStr})`;
}

export function localizeDriftNoteEn(note: string | null): string | null {
  if (!note) return note;
  if (note.includes('Confirmada en Laboratorio: en observación inicial')) {
    return 'Confirmed in Lab: initial observation (you can activate it in 1 tap).';
  }
  if (note.includes('Deriva detectada') || note.includes('ya no se sostiene')) {
    return 'Drift detected in recent window: the rule no longer holds strongly.';
  }
  if (note.includes('Reactivada')) {
    return 'Reactivated after holding again in the recent evaluation.';
  }
  return note;
}

export function localizePlaybookEntry(
  entry: CoachPlaybookEntryDTO,
  locale: AppLocale,
  tagLabels?: Record<string, string>
): CoachPlaybookEntryDTO {
  if (locale !== 'en') return entry;
  const tplEn =
    (entry.rule ? TEMPLATE_EN_BY_RULE_KEY.get(getRuleCanonicalKey(entry.rule)) : undefined) ??
    TEMPLATE_EN_BY_SPANISH_TITLE[entry.title] ??
    buildDynamicTagEnglishCopy(entry.rule, tagLabels);
  const stats = entry.stats
    ? { ...entry.stats, summary: formatHypothesisEvalSummaryEn(entry.stats) }
    : entry.stats;
  const recentEval = entry.recentEval
    ? { ...entry.recentEval, summary: formatHypothesisEvalSummaryEn(entry.recentEval) }
    : entry.recentEval;
  const summary = tplEn
    ? stats
      ? `${tplEn.text} (${stats.summary})`
      : tplEn.text
    : entry.summary;
  return {
    ...entry,
    title: tplEn?.title ?? entry.title,
    summary,
    stats,
    recentEval,
    driftNote: localizeDriftNoteEn(entry.driftNote),
  };
}

export function localizeHypothesis(
  hyp: CoachHypothesisDTO,
  locale: AppLocale,
  tagLabels?: Record<string, string>
): CoachHypothesisDTO {
  if (locale !== 'en') return hyp;
  const tplEn =
    (hyp.rule ? TEMPLATE_EN_BY_RULE_KEY.get(getRuleCanonicalKey(hyp.rule)) : undefined) ??
    (hyp.title ? TEMPLATE_EN_BY_SPANISH_TITLE[hyp.title] : undefined) ??
    buildDynamicTagEnglishCopy(hyp.rule ?? null, tagLabels);
  const evalResult = hyp.evalResult
    ? { ...hyp.evalResult, summary: formatHypothesisEvalSummaryEn(hyp.evalResult) }
    : hyp.evalResult;
  return {
    ...hyp,
    title: tplEn?.title ?? hyp.title,
    text: tplEn?.text ?? hyp.text,
    evalResult,
    evidence: evalResult ? evalResult.summary : hyp.evidence,
  };
}
