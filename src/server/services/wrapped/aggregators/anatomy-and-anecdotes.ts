import {
  getLocalizedDiscomfortZoneLabel,
  getLocalizedMuscleGroupLabel,
  getLocalizedMuscleSubgroupLabel,
} from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { median } from '../../../../shared/math.js';
import {
  ESSENTIAL_SUBGROUP_IDS,
  MUSCLE_GROUP_VISUALS,
  MUSCLE_SUBGROUP_BY_ID,
  STRENGTH_MUSCLE_GROUPS,
  type MuscleSubgroup,
} from '../../../../shared/muscle-taxonomy.js';
import type {
  AnnualWrappedMovementPatternId,
  AnnualWrappedPayloadDTO,
  DiscomfortZoneId,
  MuscleGroup,
} from '../../../../shared/types.js';
import {
  getLocalDatePartsInTz,
  getLocalHourMinuteInTz,
  parseLocalDateTimeIsoToUnixInTz,
} from '../../../utils/time.js';
import type { HealthDailyRow } from '../../analytics/health-features.js';
import type { DailyCheckinRow } from '../../checkins.js';
import { round1 } from '../../fitness/shared.js';
import { sanitizeUntrustedPromptText } from '../../health-coach/prompts.js';
import {
  MOVEMENT_PATTERN_LABELS_EN,
  MOVEMENT_PATTERN_LABELS_ES,
  getMonthName,
} from '../helpers.js';

const MAJOR_MOTOR_GROUPS: readonly MuscleGroup[] = [
  'chest',
  'back',
  'shoulders',
  'quads',
  'hamstrings',
  'glutes',
  'core',
];

const GROUP_DISCOMFORT_ZONES: Partial<Record<MuscleGroup, readonly DiscomfortZoneId[]>> = {
  quads: ['knee'],
  hamstrings: ['lower_back', 'hip'],
  glutes: ['lower_back', 'hip'],
  chest: ['shoulder', 'elbow'],
  shoulders: ['shoulder'],
  back: ['lower_back', 'elbow', 'fingers_pulleys', 'forearm'],
  forearms: ['fingers_pulleys', 'forearm', 'wrist', 'elbow'],
};

function diffIsoDaysSimple(fromIso: string, toIso: string): number {
  const from = Date.parse(`${fromIso}T00:00:00Z`);
  const to = Date.parse(`${toIso}T00:00:00Z`);
  if (!Number.isFinite(from) || !Number.isFinite(to)) return 0;
  return Math.round((to - from) / 86_400_000);
}

function pickSample<T>(arr: T[], limit: number): T[] {
  if (arr.length <= limit) return arr;
  const out: T[] = [];
  const step = (arr.length - 1) / Math.max(1, limit - 1);
  for (let i = 0; i < limit; i += 1) {
    out.push(arr[Math.round(i * step)]!);
  }
  return out;
}

export interface AnnualWrappedAnecdotes {
  laziestMonth: { month: string; workouts: number } | null;
  longestSession: { name: string; dateIso: string; minutes: number; preWorkout: boolean } | null;
  shortestSession: { name: string; dateIso: string; minutes: number } | null;
  prsList: string[];
  topExercises: Array<{ name: string; setsCount: number; volumeKg: number }>;
  fullMuscleMap: Array<{ label: string; effectiveSets: number }>;
  discomfortZones: Array<{ zoneId: string; label: string; daysCount: number }>;
  sleepExtremes: {
    shortestSleep: { dateIso: string; hours: number; bedtime: string | null } | null;
    latestBedtime: { dateIso: string; bedtime: string; sleepHours: number | null } | null;
    nightsUnder6h: number;
    worstHrvNight: {
      dateIso: string;
      hrvMs: number;
      sleepHours: number | null;
      restingHrBpm: number | null;
    } | null;
    bestHrvNight: AnnualWrappedPayloadDTO['health']['bestRecoveryNight'];
  };
  workoutNotes: Array<{ dateIso: string; workout: string; note: string }>;
  checkinNotes: Array<{ dateIso: string; energy: number | null; stress: number | null; note: string }>;
}

/**
 * Calcula el mayor progreso consolidado de e1RM comparando medianas temporales
 * (evita saltos engañosos de 2 sesiones o accesorios probados una sola vez).
 */
export function computeConsolidatedE1RmGain(
  exerciseTimeline: ReadonlyMap<
    string,
    { name: string; points: Array<{ dateIso: string; e1rm: number }> }
  >
): AnnualWrappedPayloadDTO['strength']['biggestE1RmGain'] {
  let best: AnnualWrappedPayloadDTO['strength']['biggestE1RmGain'] = null;
  let bestScore = -Infinity;

  for (const tl of exerciseTimeline.values()) {
    const pts = tl.points;
    if (pts.length < 6) continue;
    if (diffIsoDaysSimple(pts[0]!.dateIso, pts[pts.length - 1]!.dateIso) < 28) continue;
    const startE1Rm = median(pts.slice(0, 3).map((p) => p.e1rm));
    if (startE1Rm === null || startE1Rm <= 0) continue;
    let bestRollingEnd = -Infinity;
    for (let i = 3; i <= pts.length - 3; i += 1) {
      const m = median([pts[i]!.e1rm, pts[i + 1]!.e1rm, pts[i + 2]!.e1rm]);
      if (m !== null && m > bestRollingEnd) bestRollingEnd = m;
    }
    if (!Number.isFinite(bestRollingEnd)) {
      bestRollingEnd = median(pts.slice(-3).map((p) => p.e1rm)) ?? startE1Rm;
    }
    const deltaKg = round1(bestRollingEnd - startE1Rm);
    const deltaPct = round1((deltaKg / startE1Rm) * 100);
    if (deltaKg < 2.5 || deltaPct < 3) continue;
    const score = deltaPct * Math.log2(pts.length);
    if (score > bestScore) {
      bestScore = score;
      best = {
        name: tl.name,
        startE1RmKg: round1(startE1Rm),
        endE1RmKg: round1(bestRollingEnd),
        deltaKg,
        deltaPct,
        sessionsCount: pts.length,
        isConsolidated: true,
      };
    }
  }

  if (best) return best;

  for (const tl of exerciseTimeline.values()) {
    const pts = tl.points;
    if (pts.length < 3 || pts.length >= 6) continue;
    const startE1Rm = median(pts.slice(0, 2).map((p) => p.e1rm));
    const endE1Rm = median(pts.slice(-2).map((p) => p.e1rm));
    if (startE1Rm === null || endE1Rm === null || startE1Rm <= 0) continue;
    const deltaKg = round1(endE1Rm - startE1Rm);
    const deltaPct = round1((deltaKg / startE1Rm) * 100);
    if (deltaKg < 2.5 || deltaPct < 4) continue;
    const score = deltaPct * Math.log2(pts.length);
    if (score > bestScore) {
      bestScore = score;
      best = {
        name: tl.name,
        startE1RmKg: round1(startE1Rm),
        endE1RmKg: round1(endE1Rm),
        deltaKg,
        deltaPct,
        sessionsCount: pts.length,
        isConsolidated: false,
      };
    }
  }

  return best;
}

export function buildAnatomySummary(params: {
  muscleEffectiveSets: ReadonlyMap<MuscleGroup, number>;
  subgroupEffectiveSets: ReadonlyMap<MuscleSubgroup, number>;
  patternEffectiveSets: Record<AnnualWrappedMovementPatternId, number>;
  discomfortDaysByZone: ReadonlyMap<string, number>;
  locale: AppLocale;
}) {
  const {
    muscleEffectiveSets,
    subgroupEffectiveSets,
    patternEffectiveSets,
    discomfortDaysByZone,
    locale,
  } = params;

  const totalEffectiveMuscleSets = round1(
    [...muscleEffectiveSets.values()].reduce((acc, v) => acc + v, 0)
  );
  const rankedMuscles = STRENGTH_MUSCLE_GROUPS.map((mg) => {
    const eff = round1(muscleEffectiveSets.get(mg) ?? 0);
    return {
      group: mg,
      label: getLocalizedMuscleGroupLabel(mg, locale),
      hex: MUSCLE_GROUP_VISUALS[mg].hex,
      effectiveSets: eff,
      pct: totalEffectiveMuscleSets > 0 ? round1((eff / totalEffectiveMuscleSets) * 100) : 0,
    };
  });
  const topGroups = rankedMuscles
    .filter((m) => m.effectiveSets > 0)
    .sort((a, b) => b.effectiveSets - a.effectiveSets)
    .slice(0, 4);

  const patternLabels = locale === 'en' ? MOVEMENT_PATTERN_LABELS_EN : MOVEMENT_PATTERN_LABELS_ES;
  const totalPatternSets = round1(
    Object.values(patternEffectiveSets).reduce((acc, v) => acc + v, 0)
  );
  const movementPatterns: NonNullable<AnnualWrappedPayloadDTO['anatomy']['movementPatterns']> = (
    ['push', 'pull', 'knee', 'hinge', 'core'] as const
  ).map((id) => {
    const eff = round1(patternEffectiveSets[id]);
    return {
      id,
      label: patternLabels[id],
      effectiveSets: eff,
      pct: totalPatternSets > 0 ? round1((eff / totalPatternSets) * 100) : 0,
    };
  });

  const isProtectedByDiscomfort = (group: MuscleGroup): boolean => {
    const zones = GROUP_DISCOMFORT_ZONES[group] ?? [];
    return zones.some((z) => (discomfortDaysByZone.get(z) ?? 0) >= 8);
  };

  let neglectedGroup: AnnualWrappedPayloadDTO['anatomy']['neglectedGroup'] = null;
  if (totalEffectiveMuscleSets > 0) {
    const majorRanked = rankedMuscles
      .filter((m) => MAJOR_MOTOR_GROUPS.includes(m.group))
      .sort((a, b) => a.effectiveSets - b.effectiveSets);
    const nonProtectedMajor = majorRanked.find(
      (m) => !isProtectedByDiscomfort(m.group) && m.pct < 12
    );
    const candidate =
      nonProtectedMajor ??
      majorRanked[0] ??
      rankedMuscles.slice().sort((a, b) => a.effectiveSets - b.effectiveSets)[0] ??
      null;
    if (candidate) {
      neglectedGroup = {
        group: candidate.group,
        label: candidate.label,
        effectiveSets: candidate.effectiveSets,
        protectedByDiscomfort: isProtectedByDiscomfort(candidate.group),
      };
    }
  }

  const topSubgroups = [...subgroupEffectiveSets.entries()]
    .map(([subgroup, sets]) => {
      const def = MUSCLE_SUBGROUP_BY_ID[subgroup];
      return {
        subgroup,
        label: getLocalizedMuscleSubgroupLabel(subgroup, locale).label,
        group: def.parentGroup,
        effectiveSets: round1(sets),
      };
    })
    .filter((x) => x.effectiveSets > 0)
    .sort((a, b) => b.effectiveSets - a.effectiveSets)
    .slice(0, 5);

  const neglectedEssentialSubgroup =
    totalEffectiveMuscleSets > 0
      ? [...ESSENTIAL_SUBGROUP_IDS]
          .map((subgroup) => {
            const def = MUSCLE_SUBGROUP_BY_ID[subgroup];
            return {
              subgroup,
              label: getLocalizedMuscleSubgroupLabel(subgroup, locale).label,
              group: def.parentGroup,
              effectiveSets: round1(subgroupEffectiveSets.get(subgroup) ?? 0),
            };
          })
          .sort((a, b) => a.effectiveSets - b.effectiveSets)[0] ?? null
      : null;

  return {
    totalEffectiveMuscleSets,
    rankedMuscles,
    topGroups,
    movementPatterns,
    neglectedGroup,
    topSubgroups,
    neglectedEssentialSubgroup,
  };
}

export function buildAnnualAnecdotes(params: {
  year: number;
  isPreview: boolean;
  timeZone: string;
  nowUnixSec?: number;
  locale: AppLocale;
  monthlyWorkouts: Array<{ month: number; label: string; workouts: number }>;
  firstActiveMonth: number | null;
  peakMonthNum: number | null;
  longestSessionRow: AnnualWrappedAnecdotes['longestSession'];
  shortestSessionRow: { name: string; dateIso: string; minutes: number; id: number } | null;
  prsForAnecdotes: Array<{ dateIso: string; text: string }>;
  exerciseAgg: ReadonlyMap<string, { name: string; setsCount: number; volumeKg: number }>;
  rankedMuscles: Array<{ label: string; effectiveSets: number }>;
  discomfortDaysByZone: ReadonlyMap<string, number>;
  healthLogsForAnalytics: HealthDailyRow[];
  bestRecoveryNight: AnnualWrappedPayloadDTO['health']['bestRecoveryNight'];
  rawWorkoutNotes: Array<{ dateIso: string; workout: string; note: string }>;
  checkins: DailyCheckinRow[];
}): AnnualWrappedAnecdotes {
  const {
    year,
    isPreview,
    timeZone,
    nowUnixSec,
    locale,
    monthlyWorkouts,
    firstActiveMonth,
    peakMonthNum,
    longestSessionRow,
    shortestSessionRow,
    prsForAnecdotes,
    exerciseAgg,
    rankedMuscles,
    discomfortDaysByZone,
    healthLogsForAnalytics,
    bestRecoveryNight,
    rawWorkoutNotes,
    checkins,
  } = params;

  const nowParts = getLocalDatePartsInTz(nowUnixSec ?? Math.floor(Date.now() / 1000), timeZone);
  const maxMonth = isPreview && year === nowParts.year ? Number(nowParts.yearMonth.slice(5, 7)) : 12;
  const activeSpanMonths = monthlyWorkouts.filter(
    (m) => m.month <= maxMonth && (firstActiveMonth === null || m.month >= firstActiveMonth)
  );
  const laziestCandidate = activeSpanMonths
    .slice()
    .sort((a, b) => a.workouts - b.workouts || a.month - b.month)[0];
  const laziestMonth =
    laziestCandidate && laziestCandidate.month !== peakMonthNum && activeSpanMonths.length >= 2
      ? { month: getMonthName(laziestCandidate.month, locale), workouts: laziestCandidate.workouts }
      : null;

  const rawCheckinNotes = checkins
    .filter((c) => c.notes && c.notes.trim().length > 0)
    .map((c) => ({
      dateIso: c.dateIso,
      energy: c.energyScore,
      stress: c.stressScore,
      note: sanitizeUntrustedPromptText(c.notes, 140) ?? '',
    }))
    .filter((c) => c.note.length > 0);

  let shortestSleep: AnnualWrappedAnecdotes['sleepExtremes']['shortestSleep'] = null;
  let latestBedtime: { dateIso: string; hhmm: string; normMin: number; sleepHours: number | null } | null = null;
  let nightsUnder6h = 0;
  let worstHrvNight: AnnualWrappedAnecdotes['sleepExtremes']['worstHrvNight'] = null;

  for (const r of healthLogsForAnalytics) {
    let bedHhmm: string | null = null;
    let bedNormMin: number | null = null;
    const isMainSleep = r.sleepMinutes == null || r.sleepMinutes >= 180;
    if (r.sleepStartAt && isMainSleep) {
      const u = parseLocalDateTimeIsoToUnixInTz(r.sleepStartAt, timeZone);
      if (u != null) {
        const hm = getLocalHourMinuteInTz(new Date(u * 1000), timeZone);
        bedHhmm = hm.hhmm;
        const rawMin = hm.hour * 60 + hm.minute;
        bedNormMin = rawMin < 12 * 60 ? rawMin + 1440 : rawMin;
      }
    }
    if (r.sleepMinutes != null && r.sleepMinutes >= 60) {
      const hours = round1(r.sleepMinutes / 60);
      if (r.sleepMinutes < 360) nightsUnder6h += 1;
      if (!shortestSleep || hours < shortestSleep.hours) {
        shortestSleep = { dateIso: r.dateIso, hours, bedtime: bedHhmm };
      }
    }
    if (bedNormMin != null && bedHhmm) {
      if (!latestBedtime || bedNormMin > latestBedtime.normMin) {
        latestBedtime = {
          dateIso: r.dateIso,
          hhmm: bedHhmm,
          normMin: bedNormMin,
          sleepHours: r.sleepMinutes != null ? round1(r.sleepMinutes / 60) : null,
        };
      }
    }
    if (r.hrvMs != null && r.hrvMs > 0) {
      const hrv = round1(r.hrvMs);
      if (!worstHrvNight || hrv < worstHrvNight.hrvMs) {
        worstHrvNight = {
          dateIso: r.dateIso,
          hrvMs: hrv,
          sleepHours: r.sleepMinutes != null ? round1(r.sleepMinutes / 60) : null,
          restingHrBpm: r.restingHrBpm,
        };
      }
    }
  }

  return {
    laziestMonth,
    longestSession: longestSessionRow,
    shortestSession:
      shortestSessionRow &&
      shortestSessionRow.dateIso !== longestSessionRow?.dateIso &&
      shortestSessionRow.minutes !== longestSessionRow?.minutes
        ? {
            name: shortestSessionRow.name,
            dateIso: shortestSessionRow.dateIso,
            minutes: shortestSessionRow.minutes,
          }
        : null,
    prsList: prsForAnecdotes.slice(-12).reverse().map((p) => p.text),
    topExercises: [...exerciseAgg.values()]
      .sort((a, b) => b.setsCount - a.setsCount || b.volumeKg - a.volumeKg)
      .slice(0, 6)
      .map((e) => ({ name: e.name, setsCount: e.setsCount, volumeKg: Math.round(e.volumeKg) })),
    fullMuscleMap: rankedMuscles
      .slice()
      .sort((a, b) => b.effectiveSets - a.effectiveSets)
      .map((m) => ({ label: m.label, effectiveSets: m.effectiveSets })),
    discomfortZones: [...discomfortDaysByZone.entries()]
      .sort((a, b) => b[1] - a[1])
      .map(([zoneId, daysCount]) => ({
        zoneId,
        label: getLocalizedDiscomfortZoneLabel(zoneId as DiscomfortZoneId, locale).label,
        daysCount,
      })),
    sleepExtremes: {
      shortestSleep,
      latestBedtime: latestBedtime
        ? {
            dateIso: latestBedtime.dateIso,
            bedtime: latestBedtime.hhmm,
            sleepHours: latestBedtime.sleepHours,
          }
        : null,
      nightsUnder6h,
      worstHrvNight,
      bestHrvNight: bestRecoveryNight,
    },
    workoutNotes: pickSample(rawWorkoutNotes, 6),
    checkinNotes: pickSample(rawCheckinNotes, 6),
  };
}
