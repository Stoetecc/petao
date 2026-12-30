import {
  CLIMBING_COLOR_IDS,
  CLIMBING_LEVEL_BY_ID,
  climbingColorForScore,
  computeClimbingRouteScore,
  formatClimbingRouteLabel,
} from '../../../shared/climbing.js';
import type { AppLocale } from '../../../shared/i18n.js';
import type {
  ClimbingColorId,
  CoachMuscleFreshnessDTO,
  CoachPreWorkoutClimbingContextDTO,
  CoachReadinessTrafficLight,
  DiscomfortSeverity,
  DiscomfortZoneId,
  MuscleGroup,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import type { ClimbingRouteLogRow, WorkoutLogRow } from '../analytics/index.js';
import { classifyWorkoutActivity } from '../fitness.js';
import { diffDaysIso } from './workout-briefing-cache.js';

export const CLIMBING_SECONDARY_MUSCLES: MuscleGroup[] = ['forearms', 'back', 'biceps', 'core'];

function mapClimbingRouteToColorIdx(route: ClimbingRouteLogRow): number | null {
  if (route.colors.length > 0) {
    let maxIdx = -1;
    for (const c of route.colors) {
      const idx = CLIMBING_COLOR_IDS.indexOf(c);
      if (idx > maxIdx) maxIdx = idx;
    }
    if (maxIdx >= 0) return maxIdx;
  }
  if (route.manualGrade) {
    const score = computeClimbingRouteScore([], route.manualGrade);
    if (score > 0) {
      const color = climbingColorForScore(score);
      if (color) return CLIMBING_COLOR_IDS.indexOf(color);
    }
  }
  return null;
}

const CLIMBING_COLOR_EN: Record<ClimbingColorId, string> = {
  blue: 'Blue',
  green: 'Green',
  orange: 'Orange',
  yellow: 'Yellow',
  purple: 'Purple',
  red: 'Red',
  black: 'Black',
};

function formatClimbingColorList(
  colors: ReadonlyArray<ClimbingColorId>,
  locale: AppLocale
): string {
  return colors
    .map((c) => (locale === 'en' ? CLIMBING_COLOR_EN[c] : CLIMBING_LEVEL_BY_ID[c].colorEs))
    .join('/');
}

export function buildClimbingPreWorkoutContext(params: {
  todayIso: string;
  workouts: WorkoutLogRow[];
  trafficLight: CoachReadinessTrafficLight;
  freshnessByMuscle: Map<string, CoachMuscleFreshnessDTO>;
  climbingDiscomforts?: Array<{ zone: DiscomfortZoneId; label: string; severity: DiscomfortSeverity }>;
  locale?: AppLocale;
}): CoachPreWorkoutClimbingContextDTO {
  const locale: AppLocale = params.locale ?? 'es';
  const isEn = locale === 'en';
  const window14Start = shiftDateIso(params.todayIso, -13);
  const climbingWorkouts = params.workouts
    .filter((w) => {
      if (w.dateIso > params.todayIso) return false;
      const kind =
        w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
      return kind === 'indoor_climbing';
    })
    .sort((a, b) => {
      const cmp = b.dateIso.localeCompare(a.dateIso);
      return cmp !== 0 ? cmp : b.startedAt - a.startedAt;
    });

  const last = climbingWorkouts[0] ?? null;
  const routes = last?.climbingRoutes ?? [];
  const lastCompletedRoutes = routes.filter((r) => r.isCompleted).length;
  const daysSinceLast = last ? diffDaysIso(last.dateIso, params.todayIso) : null;

  let lastBestRouteLabel: string | null = null;
  let bestScore = -Infinity;
  let bestWasCompleted = false;
  for (const r of routes) {
    const score = computeClimbingRouteScore(r.colors, r.manualGrade);
    if (score > bestScore || (score === bestScore && r.isCompleted && !bestWasCompleted)) {
      bestScore = score;
      bestWasCompleted = r.isCompleted;
      const baseLabel = isEn
        ? [
            r.colors.map((c) => CLIMBING_COLOR_EN[c]).join(' / '),
            r.manualGrade?.trim() || '',
          ]
            .filter(Boolean)
            .join(' · ') || 'Unrated'
        : formatClimbingRouteLabel({
            colors: r.colors,
            manualGrade: r.manualGrade,
          });
      lastBestRouteLabel = r.isCompleted
        ? baseLabel
        : `${baseLabel} ${isEn ? '(project)' : '(proyecto)'}`;
    }
  }

  const sessionsLast14d = climbingWorkouts.filter((w) => w.dateIso >= window14Start).length;
  const avgClimbFreshness =
    CLIMBING_SECONDARY_MUSCLES.reduce(
      (sum, mg) => sum + (params.freshnessByMuscle.get(mg)?.freshnessPct ?? 90),
      0
    ) / CLIMBING_SECONDARY_MUSCLES.length;
  const forearmsFreshness = params.freshnessByMuscle.get('forearms')?.freshnessPct;
  const climbingMusclesFreshnessPct = Math.round(
    Math.min(avgClimbFreshness, forearmsFreshness ?? avgClimbFreshness)
  );

  const sessionsWithRoutes = climbingWorkouts
    .filter((w) => (w.climbingRoutes?.length ?? 0) > 0)
    .slice(0, 5);

  const climbingDiscomforts = (params.climbingDiscomforts ?? []).filter((d) => d.severity >= 2);
  const maxClimbDiscomfort =
    climbingDiscomforts.length > 0
      ? Math.max(...climbingDiscomforts.map((d) => d.severity))
      : null;

  let progressionAction: 'push' | 'hold' | 'deload' | 'new';
  if (sessionsWithRoutes.length === 0) {
    progressionAction = 'new';
  } else if (
    params.trafficLight === 'red' ||
    climbingMusclesFreshnessPct < 45 ||
    maxClimbDiscomfort === 3
  ) {
    progressionAction = 'deload';
  } else if (
    params.trafficLight === 'green' &&
    climbingMusclesFreshnessPct >= 75 &&
    maxClimbDiscomfort === null &&
    (daysSinceLast === null || daysSinceLast >= 1)
  ) {
    progressionAction = 'push';
  } else {
    progressionAction = 'hold';
  }

  let bestCompletedIdx: number | null = null;
  let highestProjectIdx: number | null = null;
  const completedIdxs: number[] = [];
  for (const w of sessionsWithRoutes) {
    for (const r of w.climbingRoutes ?? []) {
      const idx = mapClimbingRouteToColorIdx(r);
      if (idx === null) continue;
      if (r.isCompleted) {
        completedIdxs.push(idx);
        if (bestCompletedIdx === null || idx > bestCompletedIdx) bestCompletedIdx = idx;
      } else {
        if (highestProjectIdx === null || idx > highestProjectIdx) highestProjectIdx = idx;
      }
    }
  }

  let consolidatedIdx: number | null = null;
  if (completedIdxs.length > 0) {
    const sorted = [...completedIdxs].sort((a, b) => a - b);
    consolidatedIdx = sorted[Math.floor((sorted.length - 1) * 0.75)]!;
  }

  const resolvedCompletedIdx =
    consolidatedIdx !== null
      ? consolidatedIdx
      : highestProjectIdx !== null
        ? Math.max(0, highestProjectIdx - 1)
        : 1;
  const openProjectIdx =
    highestProjectIdx !== null && highestProjectIdx > resolvedCompletedIdx ? highestProjectIdx : null;

  const avgRouteCount =
    sessionsWithRoutes.length > 0
      ? Math.round(
          sessionsWithRoutes.reduce((sum, w) => sum + (w.climbingRoutes?.length ?? 0), 0) /
            sessionsWithRoutes.length
        )
      : 7;
  const baselineRoutes = Math.max(4, Math.min(16, avgRouteCount));

  let recommendedMinRoutes: number;
  let recommendedMaxRoutes: number;
  let warmupColors: ClimbingColorId[];
  let workingColors: ClimbingColorId[];
  let projectColors: ClimbingColorId[];
  let recommendedMaxAttempts: number;
  let guidance: string;

  if (progressionAction === 'new') {
    recommendedMinRoutes = 5;
    recommendedMaxRoutes = 8;
    warmupColors = ['blue'];
    workingColors = ['green', 'orange'];
    projectColors = [];
    recommendedMaxAttempts = 3;
    guidance = isEn
      ? 'Start with comfortable routes to warm up tendons and look for smooth blocks with margin.'
      : 'Empieza con rutas cómodas para calentar tendones y busca bloques fluidos con margen.';
  } else if (progressionAction === 'deload') {
    recommendedMinRoutes = Math.max(4, Math.round(baselineRoutes * 0.7));
    recommendedMaxRoutes = Math.max(recommendedMinRoutes + 1, Math.round(baselineRoutes * 0.85));
    const workIdx = Math.max(0, resolvedCompletedIdx - 1);
    warmupColors = workIdx > 0 ? [CLIMBING_COLOR_IDS[workIdx - 1]!] : ['blue'];
    workingColors = [CLIMBING_COLOR_IDS[workIdx]!];
    projectColors = [];
    recommendedMaxAttempts = 2;
    guidance = isEn
      ? 'Prioritize technical volume on comfortable grades and avoid limit projects for fingers/forearms.'
      : 'Prioriza volumen técnico en grados cómodos y evita proyectos al límite de dedos/antebrazo.';
  } else if (progressionAction === 'push') {
    recommendedMinRoutes = Math.max(5, baselineRoutes - 1);
    recommendedMaxRoutes = Math.max(recommendedMinRoutes + 2, baselineRoutes + 2);
    const workIdx = resolvedCompletedIdx;
    const hasHigherPeak =
      (bestCompletedIdx !== null && bestCompletedIdx > workIdx) || openProjectIdx !== null;
    const projIdx = hasHigherPeak
      ? Math.max(bestCompletedIdx ?? 0, openProjectIdx ?? 0)
      : bestCompletedIdx !== null && workIdx === bestCompletedIdx
        ? Math.min(CLIMBING_COLOR_IDS.length - 1, workIdx + 1)
        : -1;
    warmupColors =
      workIdx >= 2
        ? [CLIMBING_COLOR_IDS[workIdx - 2]!, CLIMBING_COLOR_IDS[workIdx - 1]!]
        : ['blue'];
    workingColors = [CLIMBING_COLOR_IDS[workIdx]!];
    projectColors = projIdx > workIdx ? [CLIMBING_COLOR_IDS[projIdx]!] : [];
    recommendedMaxAttempts = 4;
    guidance = isEn
      ? 'Back, arms and core are fresh: good day to push projects or try a new grade.'
      : 'Espalda, brazos y core frescos: buen día para apretar en proyectos o probar grado nuevo.';
  } else {
    recommendedMinRoutes = Math.max(4, baselineRoutes - 1);
    recommendedMaxRoutes = Math.max(recommendedMinRoutes + 2, baselineRoutes + 1);
    const workIdx = resolvedCompletedIdx;
    warmupColors =
      workIdx >= 2
        ? [CLIMBING_COLOR_IDS[workIdx - 2]!, CLIMBING_COLOR_IDS[workIdx - 1]!]
        : ['blue'];
    workingColors = [CLIMBING_COLOR_IDS[workIdx]!];
    projectColors = openProjectIdx !== null ? [CLIMBING_COLOR_IDS[openProjectIdx]!] : [];
    recommendedMaxAttempts = 3;
    guidance = isEn
      ? 'Warm up progressively and manage grip and back fatigue without going to failure.'
      : 'Calienta progresivo y controla fatiga de agarre y espalda sin llegar al fallo.';
  }

  if (climbingDiscomforts.length > 0) {
    const names = climbingDiscomforts.map((d) => `${d.label} (${d.severity}/3)`).join(', ');
    if (isEn) {
      guidance =
        maxClimbDiscomfort === 3
          ? `High discomfort in ${names}: avoid small crimps, campus boarding or max lock-offs; prioritize footwork and comfortable holds.`
          : `Moderate discomfort in ${names}: avoid limit projects or full-crimping and prioritize fluid technique.`;
    } else {
      guidance =
        maxClimbDiscomfort === 3
          ? `Molestia alta en ${names}: evita regletas pequeñas, campus o bloqueos máximos; prioriza pies y cantos cómodos.`
          : `Molestia moderada en ${names}: evita proyectos límite o agarres arqueados y prioriza técnica fluida.`;
    }
  }

  const targetSummary = isEn
    ? `${recommendedMinRoutes}-${recommendedMaxRoutes} routes · Warmup ${formatClimbingColorList(warmupColors, locale)} · Working ${formatClimbingColorList(workingColors, locale)}` +
      (projectColors.length > 0 ? ` · Project ${formatClimbingColorList(projectColors, locale)}` : '') +
      ` · max ${recommendedMaxAttempts} att.`
    : `${recommendedMinRoutes}-${recommendedMaxRoutes} rutas · Calent. ${formatClimbingColorList(warmupColors, locale)} · Bloque ${formatClimbingColorList(workingColors, locale)}` +
      (projectColors.length > 0 ? ` · Proyecto ${formatClimbingColorList(projectColors, locale)}` : '') +
      ` · máx. ${recommendedMaxAttempts} int.`;

  return {
    lastDateIso: last?.dateIso ?? null,
    daysSinceLast,
    lastDurationMinutes: last?.durationMinutes ?? null,
    lastTotalRoutes: routes.length,
    lastCompletedRoutes,
    lastBestRouteLabel,
    sessionsLast14d,
    climbingMusclesFreshnessPct,
    progressionAction,
    recommendedMinRoutes,
    recommendedMaxRoutes,
    warmupColors,
    workingColors,
    projectColors,
    recommendedMaxAttempts,
    targetSummary,
    guidance,
  };
}
