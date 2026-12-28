import {
  CLIMBING_COLOR_IDS,
  CLIMBING_LEVEL_BY_ID,
  climbingColorForScore,
  computeClimbingRouteScore,
  formatClimbingRouteLabel,
} from '../../../shared/climbing.js';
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

function formatClimbingColorListEs(colors: ReadonlyArray<ClimbingColorId>): string {
  return colors.map((c) => CLIMBING_LEVEL_BY_ID[c].colorEs).join('/');
}

export function buildClimbingPreWorkoutContext(params: {
  todayIso: string;
  workouts: WorkoutLogRow[];
  trafficLight: CoachReadinessTrafficLight;
  freshnessByMuscle: Map<string, CoachMuscleFreshnessDTO>;
  climbingDiscomforts?: Array<{ zone: DiscomfortZoneId; label: string; severity: DiscomfortSeverity }>;
}): CoachPreWorkoutClimbingContextDTO {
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
      const baseLabel = formatClimbingRouteLabel({
        colors: r.colors,
        manualGrade: r.manualGrade,
      });
      lastBestRouteLabel = r.isCompleted ? baseLabel : `${baseLabel} (proyecto)`;
    }
  }

  const sessionsLast14d = climbingWorkouts.filter((w) => w.dateIso >= window14Start).length;
  const climbingMusclesFreshnessPct = Math.round(
    CLIMBING_SECONDARY_MUSCLES.reduce(
      (sum, mg) => sum + (params.freshnessByMuscle.get(mg)?.freshnessPct ?? 90),
      0
    ) / CLIMBING_SECONDARY_MUSCLES.length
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
  for (const w of sessionsWithRoutes) {
    for (const r of w.climbingRoutes ?? []) {
      const idx = mapClimbingRouteToColorIdx(r);
      if (idx === null) continue;
      if (r.isCompleted) {
        if (bestCompletedIdx === null || idx > bestCompletedIdx) bestCompletedIdx = idx;
      } else {
        if (highestProjectIdx === null || idx > highestProjectIdx) highestProjectIdx = idx;
      }
    }
  }

  const resolvedCompletedIdx =
    bestCompletedIdx !== null
      ? bestCompletedIdx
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
    guidance =
      'Empieza con rutas cómodas para calentar tendones y busca bloques fluidos con margen.';
  } else if (progressionAction === 'deload') {
    recommendedMinRoutes = Math.max(4, Math.round(baselineRoutes * 0.7));
    recommendedMaxRoutes = Math.max(recommendedMinRoutes + 1, Math.round(baselineRoutes * 0.85));
    const workIdx = Math.max(0, resolvedCompletedIdx - 1);
    warmupColors = workIdx > 0 ? [CLIMBING_COLOR_IDS[workIdx - 1]!] : ['blue'];
    workingColors = [CLIMBING_COLOR_IDS[workIdx]!];
    projectColors = [];
    recommendedMaxAttempts = 2;
    guidance =
      'Prioriza volumen técnico en grados cómodos y evita proyectos al límite de dedos/antebrazo.';
  } else if (progressionAction === 'push') {
    recommendedMinRoutes = Math.max(5, baselineRoutes - 1);
    recommendedMaxRoutes = Math.max(recommendedMinRoutes + 2, baselineRoutes + 2);
    const workIdx = resolvedCompletedIdx;
    const projIdx =
      openProjectIdx !== null
        ? openProjectIdx
        : Math.min(CLIMBING_COLOR_IDS.length - 1, workIdx + 1);
    warmupColors =
      workIdx >= 2
        ? [CLIMBING_COLOR_IDS[workIdx - 2]!, CLIMBING_COLOR_IDS[workIdx - 1]!]
        : ['blue'];
    workingColors = [CLIMBING_COLOR_IDS[workIdx]!];
    projectColors =
      projIdx > workIdx ? [CLIMBING_COLOR_IDS[projIdx]!] : [CLIMBING_COLOR_IDS[workIdx]!];
    recommendedMaxAttempts = 4;
    guidance =
      'Espalda, brazos y core frescos: buen día para apretar en proyectos o probar grado nuevo.';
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
    guidance =
      'Calienta progresivo y controla fatiga de agarre y espalda sin llegar al fallo.';
  }

  if (climbingDiscomforts.length > 0) {
    const names = climbingDiscomforts.map((d) => `${d.label} (${d.severity}/3)`).join(', ');
    guidance =
      maxClimbDiscomfort === 3
        ? `Molestia alta en ${names}: evita regletas pequeñas, campus o bloqueos máximos; prioriza pies y cantos cómodos.`
        : `Molestia moderada en ${names}: evita proyectos límite o agarres arqueados y prioriza técnica fluida.`;
  }

  const targetSummary =
    `${recommendedMinRoutes}-${recommendedMaxRoutes} rutas · Calent. ${formatClimbingColorListEs(warmupColors)} · Bloque ${formatClimbingColorListEs(workingColors)}` +
    (projectColors.length > 0 ? ` · Proyecto ${formatClimbingColorListEs(projectColors)}` : '') +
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
