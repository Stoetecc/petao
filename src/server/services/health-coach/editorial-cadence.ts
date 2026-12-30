import type Database from 'better-sqlite3';
import type {
  CoachAnalyticsResponseDTO,
  CoachEditorialFocusDomain,
  CoachEditorialGuidanceDTO,
  CoachEditorialTopicDirectiveDTO,
  CoachEditorialTopicId,
  CoachOutputDTO,
  CoachPeriod,
  CoachRunEdition,
  CoachScope,
  CoachSignalDTO,
  CoachSignalKind,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import { mean } from '../analytics/health-features.js';
import { sanitizeUntrustedPromptText } from './prompts.js';

export interface RecentCompletedReport {
  rangeStart: string;
  rangeEnd: string;
  edition: string;
  output: CoachOutputDTO;
}

const SIGNAL_KIND_TO_TOPIC: Partial<Record<CoachSignalKind, CoachEditorialTopicId>> = {
  sleep_debt_high: 'sleep_schedule_debt',
  circadian_irregularity: 'sleep_schedule_debt',
  preworkout_sleep_impact: 'sleep_schedule_debt',
  autonomic_drop: 'autonomic_fatigue',
  exercise_plateau: 'training_plateau_volume',
  exercise_regression: 'training_plateau_volume',
  subgroup_imbalance: 'training_plateau_volume',
  muscle_volume_shift: 'training_plateau_volume',
  acwr_spike: 'load_acwr',
  underload_deload: 'load_acwr',
  body_trend_divergence: 'body_weight_trend',
  persistent_discomfort: 'discomfort_ache',
};

const TOPIC_LABELS: Record<CoachEditorialTopicId, string> = {
  sleep_schedule_debt: 'Horario irregular y deuda de sueño',
  autonomic_fatigue: 'Fatiga autonómica (HRV / FC reposo)',
  training_plateau_volume: 'Estancamiento o reparto de volumen muscular',
  load_acwr: 'Nivel de carga aguda/crónica (ACWR)',
  body_weight_trend: 'Tendencia de peso corporal',
  discomfort_ache: 'Molestia articular o muscular persistente',
};

const TOPIC_KEYWORD_PATTERNS: Record<CoachEditorialTopicId, RegExp> = {
  sleep_schedule_debt:
    /\b(sue[ñn]o|horario|circadian|acostar|deuda|d[eé]ficit de descanso|descanso nocturno|madrug|trasnoch|sleep|bedtime|debt|rest deficit|late night)\b/i,
  autonomic_fatigue:
    /\b(hrv|vfc|fc\s*(?:en\s*)?reposo|fatiga auton[oó]mica|recuperaci[oó]n auton[oó]mica|resting\s*hr|rhr|autonomic fatigue|autonomic recovery)\b/i,
  training_plateau_volume:
    /\b(estancamiento|estancad|retroceso|antagonistas|subgrupos|desequilibrio muscular|volumen muscular|plateau|stalled|regression|antagonists|subgroups|muscle volume)\b/i,
  load_acwr: /\b(acwr|sobrecarga|pico de carga|descarga|carga aguda|overload|load spike|deload|acute load)\b/i,
  body_weight_trend:
    /\b(peso ema|ritmo de peso|composici[oó]n corporal|porcentaje de grasa|cintura|ema weight|weight trend|body composition|body fat|waist)\b/i,
  discomfort_ache:
    /\b(molestia|dolor|sobrecarga articular|hombro|codo|mu[ñn]eca|lumbar|rodilla|discomfort|pain|soreness|shoulder|elbow|wrist|lower back|knee)\b/i,
};

const FOCUS_DOMAIN_DIRECTIVES: Record<CoachEditorialFocusDomain, string> = {
  training_performance:
    'Prioriza como hilo conductor del titular y resumen el rendimiento, volumen, calidad de sesiones o progresión en entrenamiento (fuerza, escalada o cardio).',
  assimilation_autonomic:
    'Prioriza como hilo conductor del titular y resumen la respuesta autonómica (HRV/FC reposo), la asimilación de carga y la estabilidad o resiliencia fisiológica.',
  activity_body:
    'Prioriza como hilo conductor del titular y resumen la actividad diaria (pasos/NEAT), el balance energético o la evolución corporal.',
  sleep_recovery:
    'Prioriza como hilo conductor del titular y resumen la recuperación nocturna, el descanso y la gestión de fatiga.',
  synergies:
    'Prioriza como hilo conductor del titular y resumen los cruces entre dominios (entrenamiento × recuperación, hábitos o check-in).',
};

function parseClockHHMM(clock: string | null | undefined): number | null {
  if (!clock) return null;
  const m = clock.match(/^(\d{2}):(\d{2})$/);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isInteger(h) || !Number.isInteger(min) || h < 0 || h > 23 || min < 0 || min > 59) {
    return null;
  }
  return h * 60 + min;
}

function circularMeanClockMinutes(clocks: Array<string | null | undefined>): number | null {
  const mins: number[] = [];
  for (const c of clocks) {
    const parsed = parseClockHHMM(c);
    if (parsed !== null) mins.push(parsed);
  }
  if (mins.length === 0) return null;
  let sinSum = 0;
  let cosSum = 0;
  for (const m of mins) {
    const theta = (2 * Math.PI * m) / 1440;
    sinSum += Math.sin(theta);
    cosSum += Math.cos(theta);
  }
  if (Math.hypot(sinSum, cosSum) < 1e-9) return mean(mins)!;
  const angle = Math.atan2(sinSum, cosSum);
  return (((angle * 1440) / (2 * Math.PI)) % 1440 + 1440) % 1440;
}

function signedClockDiffMin(targetMin: number, refMin: number): number {
  return (((targetMin - refMin + 720) % 1440) + 1440) % 1440 - 720;
}

function maskHeadlineDigits(headline: string): string {
  const clean = sanitizeUntrustedPromptText(headline, 120) ?? '';
  if (!clean) return '';
  return clean.replace(/\d+(?:[.,]\d+)?/g, '#');
}

function extractTopicsFromEvidenceRefs(refs: string[] | undefined): CoachEditorialTopicId[] {
  const found = new Set<CoachEditorialTopicId>();
  for (const ref of refs ?? []) {
    if (!ref.startsWith('sig:')) continue;
    const kind = ref.slice(4) as CoachSignalKind;
    const topic = SIGNAL_KIND_TO_TOPIC[kind];
    if (topic) found.add(topic);
  }
  return [...found];
}

function extractTopicsFromText(text: string): CoachEditorialTopicId[] {
  const found: CoachEditorialTopicId[] = [];
  for (const [topic, regex] of Object.entries(TOPIC_KEYWORD_PATTERNS) as Array<
    [CoachEditorialTopicId, RegExp]
  >) {
    if (regex.test(text)) found.push(topic);
  }
  return found;
}

export function classifyReportTopics(output: CoachOutputDTO): {
  headlineTopics: Set<CoachEditorialTopicId>;
  alertTopics: Set<CoachEditorialTopicId>;
  headlineDomain: CoachEditorialFocusDomain;
} {
  const headlineTopics = new Set<CoachEditorialTopicId>(extractTopicsFromText(output.titular));
  const alertTopics = new Set<CoachEditorialTopicId>();

  for (const alert of output.alertas ?? []) {
    for (const t of extractTopicsFromEvidenceRefs(alert.evidenceRefs)) {
      alertTopics.add(t);
    }
    for (const t of extractTopicsFromText(alert.texto)) {
      alertTopics.add(t);
    }
    for (const metric of alert.metricas ?? []) {
      for (const t of extractTopicsFromText(metric)) {
        alertTopics.add(t);
      }
    }
  }

  let headlineDomain: CoachEditorialFocusDomain = 'synergies';
  const titleLower = output.titular.toLowerCase();
  if (
    /\b(sue[ñn]o|horario|circadian|deuda|descanso nocturno|acostar|despertar|sleep|bedtime|wake|night rest|debt)\b/i.test(titleLower)
  ) {
    headlineDomain = 'sleep_recovery';
  } else if (
    /\b(entreno|entrenamiento|fuerza|escalada|roc[oó]dromo|bloque|v[ií]as|series|pr|r[eé]cord|cardio|ruta|volumen|press|dominad|sentadill|workout|training|strength|climbing|boulder|sets|volume|squat|bench|pull-?ups?)\b/i.test(
      titleLower
    )
  ) {
    headlineDomain = 'training_performance';
  } else if (
    /\b(hrv|vfc|reposo|auton[oó]mic|readiness|asimilaci[oó]n|acwr|carga|resiliencia|resting|assimilation|load|resilience)\b/i.test(
      titleLower
    )
  ) {
    headlineDomain = 'assimilation_autonomic';
  } else if (/\b(pasos|neat|peso|grasa|cintura|calor[ií]as|composici[oó]n|steps|weight|fat|waist|calories|body)\b/i.test(titleLower)) {
    headlineDomain = 'activity_body';
  }

  return { headlineTopics, alertTopics, headlineDomain };
}

export function loadRecentCompletedReports(
  sqlite: Database.Database,
  params: {
    period: CoachPeriod;
    scope: CoachScope;
    beforeRangeStart: string;
    limit?: number;
  }
): RecentCompletedReport[] {
  const limit = Math.max(1, Math.min(10, params.limit ?? 6));
  const rows = sqlite
    .prepare(
      `SELECT range_start, range_end, edition, output_json
       FROM coach_runs
       WHERE period = ?
         AND scope = ?
         AND kind = 'report'
         AND is_primary = 1
         AND status = 'done'
         AND range_start < ?
         AND output_json IS NOT NULL
       ORDER BY range_start DESC
       LIMIT ?`
    )
    .all(params.period, params.scope, params.beforeRangeStart, limit) as Array<{
    range_start: string;
    range_end: string;
    edition: string;
    output_json: string;
  }>;

  const out: RecentCompletedReport[] = [];
  for (const row of rows) {
    try {
      const parsed = JSON.parse(row.output_json) as CoachOutputDTO;
      if (parsed && typeof parsed.titular === 'string' && parsed.titular.trim()) {
        out.push({
          rangeStart: row.range_start,
          rangeEnd: row.range_end,
          edition: row.edition,
          output: parsed,
        });
      }
    } catch {
      // Ignore malformed historical output JSON
    }
  }
  return out;
}

function detectAcuteBreakouts(params: {
  period: CoachPeriod;
  anchorIso: string;
  analytics: CoachAnalyticsResponseDTO;
}): Set<CoachEditorialTopicId> {
  const breakouts = new Set<CoachEditorialTopicId>();
  const { analytics, period, anchorIso } = params;
  const signals = analytics.signals;

  const hasIllnessOrStrain = signals.some(
    (s) => s.kind === 'nocturnal_strain' || s.kind === 'illness_reported'
  );
  const autonomicDrop = signals.find((s) => s.kind === 'autonomic_drop');
  if (autonomicDrop && (autonomicDrop.severity === 'alert' || hasIllnessOrStrain)) {
    breakouts.add('autonomic_fatigue');
  }

  const discomfort = signals.find((s) => s.kind === 'persistent_discomfort');
  if (discomfort && discomfort.severity === 'alert') {
    breakouts.add('discomfort_ache');
  }

  const acwrSpike = signals.find((s) => s.kind === 'acwr_spike');
  if (acwrSpike && acwrSpike.severity === 'alert') {
    breakouts.add('load_acwr');
  }

  if (period === 'day') {
    const series = analytics.presets.sleepAutonomic.series;
    const todayPt = series.find((p) => p.dateIso === anchorIso);
    const prev6Start = shiftDateIso(anchorIso, -6);
    const prev6Pts = series.filter((p) => p.dateIso >= prev6Start && p.dateIso < anchorIso);

    const prev6Sleeps = prev6Pts
      .map((p) => p.sleepMinutes)
      .filter((v): v is number => v !== null && v >= 180);
    const prev6AvgSleep = prev6Sleeps.length >= 3 ? mean(prev6Sleeps) : null;

    const prev6Beds = prev6Pts
      .filter((p) => p.sleepMinutes == null || p.sleepMinutes >= 180)
      .map((p) => p.bedtimeClock);
    const prev6MeanBed =
      prev6Beds.filter((c) => parseClockHHMM(c) !== null).length >= 3
        ? circularMeanClockMinutes(prev6Beds)
        : null;

    const todaySleep = todayPt?.sleepMinutes ?? null;
    const todayBed = parseClockHHMM(todayPt?.bedtimeClock);
    const bedDelayMin =
      todayBed !== null && prev6MeanBed !== null
        ? Math.round(signedClockDiffMin(todayBed, prev6MeanBed))
        : null;

    const acuteSleepCrash =
      (todaySleep !== null && todaySleep < 300) ||
      (todaySleep !== null && prev6AvgSleep !== null && todaySleep <= prev6AvgSleep - 60) ||
      (bedDelayMin !== null && bedDelayMin >= 75) ||
      Boolean(autonomicDrop) ||
      hasIllnessOrStrain;

    if (acuteSleepCrash) {
      breakouts.add('sleep_schedule_debt');
    }
  }

  return breakouts;
}

function chooseRecommendedFocus(params: {
  period: CoachPeriod;
  edition?: CoachRunEdition;
  analytics: CoachAnalyticsResponseDTO;
  mutedTopics: Set<CoachEditorialTopicId>;
  lastHeadlineDomain: CoachEditorialFocusDomain | null;
}): CoachEditorialFocusDomain {
  const { analytics, mutedTopics, lastHeadlineDomain, edition } = params;
  const signals = analytics.signals;

  const hasEmergency = signals.some(
    (s) =>
      s.kind === 'nocturnal_strain' ||
      s.kind === 'illness_reported' ||
      (s.kind === 'autonomic_drop' && s.severity === 'alert')
  );
  if (hasEmergency) {
    return signals.some((s) => s.kind === 'autonomic_drop')
      ? 'assimilation_autonomic'
      : 'sleep_recovery';
  }

  const sv = analytics.presets.strengthVolume;
  const be = analytics.presets.bodyEnergy;
  const hasTraining =
    sv.kpis.workoutsCount > 0 ||
    (edition === 'morning' &&
      sv.kpis.daysSinceLastWorkout !== null &&
      sv.kpis.daysSinceLastWorkout <= 1) ||
    signals.some(
      (s) => s.preset === 'strength_volume' && s.kind === 'exercise_progression'
    );
  const hasAssimilation =
    signals.some(
      (s) =>
        s.preset === 'assimilation' &&
        (s.kind === 'autonomic_peak' || s.kind === 'acwr_spike')
    ) || analytics.readiness.score !== null;
  const hasActivityBody =
    signals.some((s) => s.preset === 'body_energy') ||
    (be.kpis.stepsPctComplete !== null && be.kpis.stepsPctComplete >= 80) ||
    be.kpis.latestWeightKg !== null;

  const candidates: CoachEditorialFocusDomain[] = [];
  if (hasTraining) candidates.push('training_performance');
  if (hasAssimilation) candidates.push('assimilation_autonomic');
  if (hasActivityBody) candidates.push('activity_body');
  if (!mutedTopics.has('sleep_schedule_debt')) {
    candidates.push('sleep_recovery');
  }
  candidates.push('synergies');

  // Rotate away from yesterday's headline domain whenever another data-rich domain exists
  if (lastHeadlineDomain) {
    const rotated = candidates.find((d) => d !== lastHeadlineDomain);
    if (rotated) return rotated;
  }

  return candidates[0] ?? 'synergies';
}

export function buildEditorialGuidance(params: {
  period: CoachPeriod;
  edition?: CoachRunEdition;
  rangeEnd: string;
  analytics: CoachAnalyticsResponseDTO;
  recentReports: RecentCompletedReport[];
}): CoachEditorialGuidanceDTO {
  const { period, edition, rangeEnd, analytics, recentReports } = params;

  const activeTopics = new Set<CoachEditorialTopicId>();
  for (const s of analytics.signals) {
    if (s.severity === 'positive') continue;
    const topic = SIGNAL_KIND_TO_TOPIC[s.kind];
    if (topic) activeTopics.add(topic);
  }

  const classifiedHistory = recentReports.map((r) => ({
    rangeStart: r.rangeStart,
    titular: r.output.titular,
    ...classifyReportTopics(r.output),
  }));

  const acuteBreakouts = detectAcuteBreakouts({
    period,
    anchorIso: rangeEnd,
    analytics,
  });

  const mostRecent = classifiedHistory[0] ?? null;
  const isMostRecentContiguous =
    mostRecent !== null &&
    (period !== 'day' || mostRecent.rangeStart >= shiftDateIso(rangeEnd, -3));

  const mutedChronicTopics: CoachEditorialTopicDirectiveDTO[] = [];
  const scheduledReminderTopics: CoachEditorialTopicDirectiveDTO[] = [];
  const mutedSet = new Set<CoachEditorialTopicId>();

  for (const topic of activeTopics) {
    const topicLabel = TOPIC_LABELS[topic];
    if (acuteBreakouts.has(topic)) continue;

    const recent4 = classifiedHistory.slice(0, 4);
    const headlineRepeats = recent4.filter((h) => h.headlineTopics.has(topic)).length;
    const mentionedInPrevious =
      isMostRecentContiguous && mostRecent !== null && mostRecent.alertTopics.has(topic);

    if (period === 'day' && mentionedInPrevious) {
      mutedSet.add(topic);
      mutedChronicTopics.push({
        topic,
        topicLabel,
        directive:
          'Día de tregua para este patrón crónico estable (ya se señaló en el informe anterior y hoy no empeoró de forma aguda): NO lo pongas en el titular, NO abras el resumen con él, omítelo de alertas hoy y no repitas el mismo sermón en sugerencias; si influye en el esfuerzo de hoy, úsalo solo como ajuste neutro de carga/RIR.',
      });
    } else if (
      (period === 'day' && recent4.some((h) => h.alertTopics.has(topic))) ||
      (period !== 'day' && headlineRepeats >= 2)
    ) {
      scheduledReminderTopics.push({
        topic,
        topicLabel,
        directive:
          headlineRepeats >= 2
            ? 'Toca recordatorio objetivo hoy (~50% de cadencia), pero este tema ya monopolizó titulares recientes: inclúyelo con cifras claras en alertas y con una sola micro-acción concreta en sugerencias, eligiendo un titular con ángulo distinto.'
            : 'Toca recordatorio objetivo hoy: inclúyelo con cifras claras en alertas y una micro-acción realista en sugerencias, equilibrándolo con los logros objetivos del periodo.',
      });
    }
  }

  const lastHeadlineDomain =
    isMostRecentContiguous && mostRecent ? mostRecent.headlineDomain : null;
  const recommendedFocus = chooseRecommendedFocus({
    period,
    edition,
    analytics,
    mutedTopics: mutedSet,
    lastHeadlineDomain,
  });

  const recentHeadlines = classifiedHistory
    .slice(0, 3)
    .map((h) => maskHeadlineDigits(h.titular))
    .filter(Boolean);

  return {
    recommendedFocus,
    focusDirective: FOCUS_DOMAIN_DIRECTIVES[recommendedFocus],
    mutedChronicTopics,
    scheduledReminderTopics,
    acuteBreakoutTopics: [...acuteBreakouts].filter((t) => activeTopics.has(t)),
    recentHeadlines,
  };
}

export function isSignalMutedByEditorialGuidance(
  signal: Pick<CoachSignalDTO, 'kind' | 'severity'>,
  guidance?: CoachEditorialGuidanceDTO
): boolean {
  if (!guidance?.mutedChronicTopics?.length || signal.severity === 'positive') {
    return false;
  }
  const topic = SIGNAL_KIND_TO_TOPIC[signal.kind];
  if (!topic) return false;
  return guidance.mutedChronicTopics.some((m) => m.topic === topic);
}

export function isSignalIdMutedByEditorialGuidance(
  evidenceId: string,
  guidance?: CoachEditorialGuidanceDTO
): boolean {
  if (!guidance?.mutedChronicTopics?.length || !evidenceId.startsWith('sig:')) {
    return false;
  }
  const kind = evidenceId.slice(4) as CoachSignalKind;
  const topic = SIGNAL_KIND_TO_TOPIC[kind];
  if (!topic) return false;
  return guidance.mutedChronicTopics.some((m) => m.topic === topic);
}

export function rankSignalsWithEditorialCadence(
  signals: CoachSignalDTO[],
  guidance?: CoachEditorialGuidanceDTO
): CoachSignalDTO[] {
  if (!guidance?.mutedChronicTopics?.length) {
    return signals;
  }
  const mutedTopics = new Set(guidance.mutedChronicTopics.map((m) => m.topic));
  return [...signals].sort((a, b) => {
    const topicA = a.severity === 'positive' ? undefined : SIGNAL_KIND_TO_TOPIC[a.kind];
    const topicB = b.severity === 'positive' ? undefined : SIGNAL_KIND_TO_TOPIC[b.kind];
    const scoreA = a.score - (topicA && mutedTopics.has(topicA) ? 28 : 0);
    const scoreB = b.score - (topicB && mutedTopics.has(topicB) ? 28 : 0);
    return scoreB - scoreA;
  });
}
