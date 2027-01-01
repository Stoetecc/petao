import { getLocalizedMuscleGroupLabel } from '../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { round1 } from '../../../shared/math.js';
import { MUSCLE_GROUP_LABELS, STRENGTH_MUSCLE_GROUPS } from '../../../shared/muscle-taxonomy.js';
import type {
  CoachMuscleFreshnessDTO,
  MuscleGroup,
  WorkoutActivityKind,
} from '../../../shared/types.js';
import { shiftDateIso } from '../../utils/time.js';
import type { WorkoutLogRow } from '../analytics/index.js';
import { classifyWorkoutActivity } from '../fitness.js';
import { CLIMBING_SECONDARY_MUSCLES } from './pre-workout-climbing.js';

export const MUSCLE_LABELS: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;

export const ALL_STRENGTH_MUSCLES: readonly MuscleGroup[] = STRENGTH_MUSCLE_GROUPS;

/** Grupos grandes/axiales con recuperación más lenta (vida media ~30 h frente a ~22 h). */
const LARGE_AXIAL_MUSCLES = new Set<MuscleGroup>([
  'quads',
  'hamstrings',
  'glutes',
  'back',
  'chest',
]);

function getMuscleHalfLifeHours(mg: MuscleGroup): number {
  return LARGE_AXIAL_MUSCLES.has(mg) ? 30 : 22;
}

function getProximityToFailureWeight(setType: string, rir: number | null | undefined): number {
  if (setType === 'failure' || (rir != null && rir <= 0)) return 1.2;
  if (rir === 1) return 1.08;
  if (rir == null || rir === 2) return 1.0;
  return 0.78;
}

export function computeMuscleFreshness(params: {
  todayIso: string;
  nowEpochSec: number;
  workouts: WorkoutLogRow[];
  locale?: AppLocale;
}): CoachMuscleFreshnessDTO[] {
  const en = params.locale === 'en';
  const window7Start = shiftDateIso(params.todayIso, -6);
  const climbingCutoffIso = shiftDateIso(params.todayIso, -2);

  const effectiveSets7d = new Map<MuscleGroup, number>();
  const acuteFatigueByMuscle = new Map<MuscleGroup, number>();
  const lastStimulusEpoch = new Map<MuscleGroup, { dateIso: string; startedAt: number }>();
  const climbingRecent = new Set<MuscleGroup>();

  for (const w of params.workouts) {
    if (w.dateIso > params.todayIso || w.startedAt > params.nowEpochSec) continue;
    const activityKind: WorkoutActivityKind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);

    const in7d = w.dateIso >= window7Start;
    const isClimbing = activityKind === 'indoor_climbing';
    const isRecentClimbing = isClimbing && w.dateIso >= climbingCutoffIso;

    if (isRecentClimbing) {
      for (const m of CLIMBING_SECONDARY_MUSCLES) {
        climbingRecent.add(m);
      }
    }

    const effSets = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    const directInWorkout = new Map<MuscleGroup, number>();
    const secondaryInWorkout = new Map<MuscleGroup, number>();
    const directWeightedInWorkout = new Map<MuscleGroup, number>();
    const secondaryWeightedInWorkout = new Map<MuscleGroup, number>();

    for (const s of effSets) {
      const rirWeight = getProximityToFailureWeight(s.setType, s.rir);
      directInWorkout.set(s.muscleGroup, (directInWorkout.get(s.muscleGroup) ?? 0) + 1);
      directWeightedInWorkout.set(
        s.muscleGroup,
        (directWeightedInWorkout.get(s.muscleGroup) ?? 0) + rirWeight
      );
      for (const sec of s.secondaryMuscles ?? []) {
        if (sec !== s.muscleGroup) {
          secondaryInWorkout.set(sec, (secondaryInWorkout.get(sec) ?? 0) + 0.5);
          secondaryWeightedInWorkout.set(
            sec,
            (secondaryWeightedInWorkout.get(sec) ?? 0) + 0.5 * rirWeight
          );
        }
      }
    }

    // If a climbing session has no logged sets (e.g. wearable or climbing routes), count systemic pull/forearm load
    if (isClimbing && effSets.length === 0) {
      const routes = w.climbingRoutes ?? [];
      const equivSets =
        routes.length > 0
          ? Math.max(
              2,
              Math.min(
                10,
                Math.round(
                  w.durationMinutes / 20 +
                    routes.reduce((acc, r) => acc + (r.isCompleted ? 0.6 : 0.35), 0)
                )
              )
            )
          : Math.max(2, Math.min(8, Math.round(w.durationMinutes / 15)));
      for (const m of CLIMBING_SECONDARY_MUSCLES) {
        secondaryInWorkout.set(m, (secondaryInWorkout.get(m) ?? 0) + equivSets * 0.5);
        secondaryWeightedInWorkout.set(
          m,
          (secondaryWeightedInWorkout.get(m) ?? 0) + equivSets * 0.5
        );
      }
    }

    const touchedMuscles = new Set<MuscleGroup>([
      ...directInWorkout.keys(),
      ...secondaryInWorkout.keys(),
    ]);
    const hoursSince = Math.max(0, (params.nowEpochSec - w.startedAt) / 3600);

    for (const mg of touchedMuscles) {
      const directSets = directInWorkout.get(mg) ?? 0;
      const secondarySets = secondaryInWorkout.get(mg) ?? 0;
      const loadSets = directSets + secondarySets;
      if (loadSets <= 0) continue;

      if (in7d) {
        effectiveSets7d.set(mg, round1((effectiveSets7d.get(mg) ?? 0) + loadSets));
      }
      if (hoursSince <= 168) {
        const directWeighted = directWeightedInWorkout.get(mg) ?? 0;
        const secondaryWeighted = secondaryWeightedInWorkout.get(mg) ?? 0;
        const halfLifeHours = getMuscleHalfLifeHours(mg);
        const decay = Math.pow(0.5, hoursSince / halfLifeHours);
        const sessionFatigue =
          directWeighted > 0
            ? Math.min(70, Math.min(70, 24 + directWeighted * 11) + Math.round(secondaryWeighted * 5))
            : Math.min(32, Math.round(secondaryWeighted * 12));
        acuteFatigueByMuscle.set(
          mg,
          (acuteFatigueByMuscle.get(mg) ?? 0) + sessionFatigue * decay
        );
      }
      const prev = lastStimulusEpoch.get(mg);
      if (
        !prev ||
        w.startedAt > prev.startedAt ||
        (w.startedAt === prev.startedAt && w.dateIso > prev.dateIso)
      ) {
        lastStimulusEpoch.set(mg, { dateIso: w.dateIso, startedAt: w.startedAt });
      }
    }
  }

  return ALL_STRENGTH_MUSCLES.map((mg) => {
    const sets7d = round1(effectiveSets7d.get(mg) ?? 0);
    const last = lastStimulusEpoch.get(mg) ?? null;
    const hoursSinceLast =
      last != null ? Math.max(0, Math.round((params.nowEpochSec - last.startedAt) / 3600)) : null;

    const acuteFatigue = Math.min(70, acuteFatigueByMuscle.get(mg) ?? 0);
    const baseFreshness = Math.round(100 - acuteFatigue);
    const climbingOverlap = climbingRecent.has(mg);
    const freshnessPct = Math.max(5, Math.min(100, baseFreshness));

    const status: CoachMuscleFreshnessDTO['status'] =
      freshnessPct >= 75 ? 'fresh' : freshnessPct >= 45 ? 'recovering' : 'fatigued';

    return {
      muscleGroup: mg,
      label: en ? getLocalizedMuscleGroupLabel(mg, 'en') : (MUSCLE_LABELS[mg] ?? mg),
      effectiveSets7d: sets7d,
      lastTrainedDateIso: last?.dateIso ?? null,
      hoursSinceLast,
      freshnessPct,
      status,
      recentSecondaryFromClimbing: climbingOverlap,
    };
  });
}
