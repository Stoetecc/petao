import { normalizeDiscomfortMap } from '../../../../shared/checkins.js';
import { getLocalizedMuscleGroupLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { MUSCLE_GROUP_LABELS } from '../../../../shared/muscle-taxonomy.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachPeriod,
  DiscomfortSeverity,
  DiscomfortZoneId,
  FitnessExerciseDTO,
  FitnessRoutineDTO,
  MuscleGroup,
  MuscleSubgroup,
  RoutineAuditPreset,
  WorkoutActivityKind,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { computeSubgroupAndRoutineAudit } from '../../fitness/routine-optimizer.js';
import { buildCardioPeriodSummary } from '../cardio.js';
import { buildClimbingPeriodSummary } from '../climbing.js';
import type { DailyCheckinRow } from '../correlations.js';
import { buildRollingExerciseTrends } from '../exercise-trends.js';
import {
  daysBetweenInclusive,
  mean,
  round1,
  type CoachInput,
  type ComputedWorkoutSummary,
  type WorkoutLogRow,
} from '../health-features.js';

const MUSCLE_LABELS: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;

const ACTIVITY_META: Array<{ kind: WorkoutActivityKind; label: string; labelEn: string }> = [
  { kind: 'strength', label: 'Fuerza', labelEn: 'Strength' },
  { kind: 'indoor_climbing', label: 'Escalada indoor', labelEn: 'Indoor climbing' },
  { kind: 'walking', label: 'Caminata', labelEn: 'Walking' },
  { kind: 'other', label: 'Otra actividad', labelEn: 'Other activity' },
];

export function buildStrengthVolumePreset(params: {
  period: CoachPeriod;
  range: {
    rangeStart: string;
    rangeEnd: string;
    prevRangeStart: string;
    prevRangeEnd: string;
  };
  windowDays: number;
  isEntirePeriodFuture: boolean;
  maxDataDate: string;
  effectiveRangeEnd: string;
  baseInput: CoachInput;
  allWorkouts: Array<WorkoutLogRow & { activityKind: WorkoutActivityKind }>;
  summarizedAll: ComputedWorkoutSummary[];
  loadWorkouts: ComputedWorkoutSummary[];
  periodAllWorkouts: ComputedWorkoutSummary[];
  sortedCheckins: DailyCheckinRow[];
  climbingHistory?: WorkoutLogRow[];
  exercises?: FitnessExerciseDTO[];
  routines?: FitnessRoutineDTO[];
  weeklyWorkoutGoal?: number;
  routineAuditPreset?: RoutineAuditPreset;
  ignoredSubgroups?: ReadonlyArray<MuscleSubgroup>;
  timeZone?: string;
  locale?: AppLocale;
}): CoachAnalyticsResponseDTO['presets']['strengthVolume'] {
  const locale: AppLocale = params.locale ?? 'es';
  const en = locale === 'en';
  const {
    period,
    range,
    windowDays,
    isEntirePeriodFuture,
    maxDataDate,
    effectiveRangeEnd,
    baseInput,
    allWorkouts,
    summarizedAll,
    loadWorkouts,
    periodAllWorkouts,
    sortedCheckins,
    timeZone,
  } = params;

  const periodLoadWorkouts = loadWorkouts.filter(
    (w) => w.raw.dateIso >= range.rangeStart && w.raw.dateIso <= range.rangeEnd
  );
  const prevLoadWorkouts = loadWorkouts.filter(
    (w) => w.raw.dateIso >= range.prevRangeStart && w.raw.dateIso <= range.prevRangeEnd
  );
  const hasPrevLoadBaseline =
    loadWorkouts.length > 0 && loadWorkouts[0]!.raw.dateIso <= range.prevRangeEnd;

  const activities = ACTIVITY_META.map((meta) => {
    const items = periodAllWorkouts.filter((w) => w.activityKind === meta.kind);
    const hrs = items.map((w) => w.raw.avgHrBpm).filter((v): v is number => v != null);
    const kcals = items.map((w) => w.raw.caloriesKcal).filter((v): v is number => v != null);
    const distMeters = items.reduce((acc, w) => acc + (w.raw.distanceMeters ?? 0), 0);
    const elevMeters = items.reduce((acc, w) => acc + (w.raw.elevationGainMeters ?? 0), 0);
    const gpsSessionsCount = items.filter((w) => Boolean(w.raw.hasGps)).length;
    return {
      kind: meta.kind,
      label: en ? meta.labelEn : meta.label,
      sessionsCount: items.length,
      totalMinutes: items.reduce((acc, w) => acc + w.raw.durationMinutes, 0),
      avgHrBpm: hrs.length > 0 ? Math.round(mean(hrs)!) : null,
      totalCaloriesKcal: kcals.length > 0 ? Math.round(kcals.reduce((a, b) => a + b, 0)) : null,
      ...(distMeters >= 100 ? { totalDistanceKm: round1(distMeters / 1000) } : {}),
      ...(elevMeters >= 1 ? { totalElevationGainMeters: Math.round(elevMeters) } : {}),
      ...(gpsSessionsCount > 0 ? { gpsSessionsCount } : {}),
    };
  }).filter((a) => a.sessionsCount > 0);

  // Muscle groups volume (apples-to-apples window)
  const mgCurEnd = isEntirePeriodFuture ? maxDataDate : effectiveRangeEnd;
  const mgCurStart = period === 'day' ? shiftDateIso(mgCurEnd, -6) : range.rangeStart;
  const mgSpanDays = mgCurStart <= mgCurEnd ? daysBetweenInclusive(mgCurStart, mgCurEnd) : 1;
  const mgPrevEnd = shiftDateIso(mgCurStart, -1);
  const mgPrevStart = shiftDateIso(mgPrevEnd, -(mgSpanDays - 1));

  const countMuscleSets = (
    startIso: string,
    endIso: string
  ): Map<MuscleGroup, { total: number; direct: number; indirect: number }> => {
    const map = new Map<MuscleGroup, { total: number; direct: number; indirect: number }>();
    const add = (mg: MuscleGroup, directDelta: number, indirectDelta: number) => {
      const cur = map.get(mg) ?? { total: 0, direct: 0, indirect: 0 };
      cur.direct = round1(cur.direct + directDelta);
      cur.indirect = round1(cur.indirect + indirectDelta);
      cur.total = round1(cur.direct + cur.indirect);
      map.set(mg, cur);
    };
    for (const w of loadWorkouts) {
      if (w.raw.dateIso < startIso || w.raw.dateIso > endIso) continue;
      for (const s of w.raw.sets) {
        if (!s.isCompleted || s.setType === 'warmup') continue;
        add(s.muscleGroup, 1, 0);
        for (const sec of s.secondaryMuscles ?? []) {
          if (sec !== s.muscleGroup) {
            add(sec, 0, 0.5);
          }
        }
      }
    }
    return map;
  };

  const curMgMap = countMuscleSets(mgCurStart, mgCurEnd);
  const prevMgMap = countMuscleSets(mgPrevStart, mgPrevEnd);
  const base4Blocks: Array<Map<MuscleGroup, { total: number; direct: number; indirect: number }>> = [];
  if (period === 'month') {
    const m4End = shiftDateIso(mgCurStart, -1);
    const m4Start = shiftDateIso(m4End, -27);
    base4Blocks.push(countMuscleSets(m4Start, m4End));
  } else {
    for (let i = 0; i < 4; i += 1) {
      const bEnd = shiftDateIso(mgCurStart, -(i * 7 + 1));
      const bStart = shiftDateIso(bEnd, -6);
      base4Blocks.push(countMuscleSets(bStart, bEnd));
    }
  }

  const allMgs = new Set<MuscleGroup>([
    ...curMgMap.keys(),
    ...prevMgMap.keys(),
    ...base4Blocks.flatMap((m) => [...m.keys()]),
  ]);

  const muscleGroups = [...allMgs]
    .map((mg) => {
      const cur = curMgMap.get(mg);
      const currentSets = cur?.total ?? 0;
      const directSets = cur?.direct ?? 0;
      const indirectSets = cur?.indirect ?? 0;
      const previousSets = prevMgMap.get(mg)?.total ?? 0;
      const avg4wSets = round1(
        base4Blocks.reduce((acc, m) => acc + (m.get(mg)?.total ?? 0), 0) / base4Blocks.length
      );
      return {
        muscleGroup: mg,
        label: en ? getLocalizedMuscleGroupLabel(mg, 'en') : (MUSCLE_LABELS[mg] ?? mg),
        currentSets,
        directSets,
        indirectSets,
        previousSets,
        avg4wSets,
        deltaSets: round1(currentSets - previousSets),
      };
    })
    .filter((m) => m.currentSets > 0 || m.previousSets > 0 || m.avg4wSets > 0)
    .sort((a, b) => b.currentSets - a.currentSets || b.avg4wSets - a.avg4wSets);

  const periodRirs = periodLoadWorkouts.flatMap((w) => w.rirValues);
  const periodHrs = periodAllWorkouts
    .map((w) => w.raw.avgHrBpm)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const periodKcals = periodAllWorkouts
    .map((w) => w.raw.caloriesKcal)
    .filter((v): v is number => v != null && Number.isFinite(v));
  const lastLoadWorkout = loadWorkouts.length > 0 ? loadWorkouts[loadWorkouts.length - 1]! : null;
  const daysSinceLastWorkout =
    !isEntirePeriodFuture && lastLoadWorkout
      ? Math.max(0, daysBetweenInclusive(lastLoadWorkout.raw.dateIso, effectiveRangeEnd) - 1)
      : null;

  const periodClimbingWorkouts = periodAllWorkouts.filter(
    (w) => w.activityKind === 'indoor_climbing'
  );
  const prevClimbingWorkouts = loadWorkouts.filter(
    (w) =>
      w.activityKind === 'indoor_climbing' &&
      w.raw.dateIso >= range.prevRangeStart &&
      w.raw.dateIso <= range.prevRangeEnd
  );
  const climbingSummary = buildClimbingPeriodSummary({
    periodClimbing: periodClimbingWorkouts,
    prevClimbing: prevClimbingWorkouts,
    history: params.climbingHistory ?? allWorkouts,
    workouts: allWorkouts,
    rangeEnd: effectiveRangeEnd,
    locale,
  });

  // Apples-to-apples comparison when the current period is still in progress
  const cardioSpanDays =
    effectiveRangeEnd < range.rangeEnd
      ? Math.max(1, daysBetweenInclusive(range.rangeStart, effectiveRangeEnd))
      : null;
  const cardioPrevEnd =
    cardioSpanDays !== null
      ? shiftDateIso(range.prevRangeStart, cardioSpanDays - 1)
      : range.prevRangeEnd;
  const prevAllWorkouts = summarizedAll.filter(
    (w) => w.raw.dateIso >= range.prevRangeStart && w.raw.dateIso <= cardioPrevEnd
  );
  const cardioSummary = buildCardioPeriodSummary({
    periodWorkouts: periodAllWorkouts,
    prevWorkouts: prevAllWorkouts,
    allWorkouts: summarizedAll,
    rangeEnd: effectiveRangeEnd,
    windowDays,
    timeZone,
  });

  const checkinAnchor7dStart = shiftDateIso(effectiveRangeEnd, -6);
  const activeDiscomfortMap = new Map<DiscomfortZoneId, DiscomfortSeverity>();
  for (const c of sortedCheckins) {
    if (c.dateIso < checkinAnchor7dStart || c.dateIso > effectiveRangeEnd) continue;
    const norm = normalizeDiscomfortMap(c.discomforts);
    for (const [z, sev] of Object.entries(norm) as Array<[DiscomfortZoneId, DiscomfortSeverity]>) {
      const prev = activeDiscomfortMap.get(z);
      if (!prev || sev > prev) activeDiscomfortMap.set(z, sev);
    }
  }

  const auditWorkouts = allWorkouts.map((w) => ({
    id: w.id,
    dateIso: w.dateIso,
    routineId: w.routineId ?? null,
    routineName: w.routineName,
    durationMinutes: w.durationMinutes,
    activityKind: w.activityKind,
    climbingRoutesCount: w.climbingRoutes?.length ?? 0,
    sets: w.sets.map((s) => ({
      exerciseId: s.exerciseId,
      exerciseName: s.exerciseName,
      muscleGroup: s.muscleGroup,
      secondaryMuscles: s.secondaryMuscles,
      primarySubgroups: s.primarySubgroups,
      secondarySubgroups: s.secondarySubgroups,
      isCompleted: s.isCompleted,
      setType: s.setType,
      weightKg: s.weightKg,
      reps: s.reps,
      rir: s.rir,
    })),
  }));

  const subgroupAudit = computeSubgroupAndRoutineAudit({
    anchorDateIso: effectiveRangeEnd,
    exercises: params.exercises ?? [],
    routines: params.routines ?? [],
    workouts: auditWorkouts,
    activeDiscomforts: activeDiscomfortMap,
    weeklyWorkoutGoal: params.weeklyWorkoutGoal ?? 4,
    preset: params.routineAuditPreset ?? 'essential',
    ignoredSubgroups: params.ignoredSubgroups ?? [],
    locale,
  });

  return {
    kpis: {
      workoutsCount: periodLoadWorkouts.length,
      prevWorkoutsCount: hasPrevLoadBaseline ? prevLoadWorkouts.length : null,
      effectiveSets: periodLoadWorkouts.reduce((a, w) => a + w.effectiveSets, 0),
      prevEffectiveSets: hasPrevLoadBaseline
        ? prevLoadWorkouts.reduce((a, w) => a + w.effectiveSets, 0)
        : null,
      volumeKg: round1(periodLoadWorkouts.reduce((a, w) => a + w.volumeKg, 0)),
      prevVolumeKg: hasPrevLoadBaseline
        ? round1(prevLoadWorkouts.reduce((a, w) => a + w.volumeKg, 0))
        : null,
      prCount: periodLoadWorkouts.reduce((a, w) => a + w.prCount, 0),
      avgRir: periodRirs.length > 0 ? round1(mean(periodRirs)!) : null,
      daysSinceLastWorkout,
      avgHrBpm: periodHrs.length > 0 ? Math.round(mean(periodHrs)!) : null,
      avgCaloriesKcal: periodKcals.length > 0 ? Math.round(mean(periodKcals)!) : null,
    },
    activities,
    muscleGroups,
    exerciseTrends: buildRollingExerciseTrends(loadWorkouts, maxDataDate, sortedCheckins),
    deloadWeeks: baseInput.training?.deloadOrDropWeeks ?? [],
    climbing: climbingSummary,
    cardio: cardioSummary,
    subgroupAudit,
  };
}
