import type Database from 'better-sqlite3';
import { safeJsonParse } from '../../../shared/math.js';
import { resolveNextRoutineInSequence } from '../../../shared/routine-sequence.js';
import type {
  CoachMuscleFreshnessDTO,
  CoachPreWorkoutBriefingDTO,
  DiscomfortSeverity,
  MuscleGroup,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
} from '../../../shared/types.js';
import {
  MUSCLE_LABELS,
  type RawRoutineItemRow,
  type RawRoutineRow,
} from './pre-workout-planning.js';
import { diffDaysIso } from './workout-briefing-cache.js';

export interface RoutinePlanConfig {
  mode: RoutineRecommendationMode;
  sequence: number[];
  skipPolicy: RoutineSequenceSkipPolicy;
}

interface RoutineEval {
  rt: RawRoutineRow;
  daysSinceLast: number | null;
  primaryMuscles: MuscleGroup[];
  allMuscles: MuscleGroup[];
  avgFreshness: number;
  fatiguedMuscles: MuscleGroup[];
  fatiguedSecondaryMuscles: MuscleGroup[];
  severeDiscomfortLabels: string[];
  moderateDiscomfortLabels: string[];
  score: number;
}

export function selectRecommendedAndChosenRoutine(params: {
  sqlite: Database.Database;
  todayIso: string;
  sessionKind: 'strength' | 'indoor_climbing';
  routineId?: number | null;
  routinePlan?: RoutinePlanConfig;
  routines: RawRoutineRow[];
  itemsByRoutine: Map<number, RawRoutineItemRow[]>;
  lastDateByRoutine: Map<number, string>;
  freshnessByMuscle: Map<string, CoachMuscleFreshnessDTO>;
  discomfortByMuscle: Map<MuscleGroup, { severity: DiscomfortSeverity; labels: string[] }>;
}): {
  recommendedRoutine: CoachPreWorkoutBriefingDTO['recommendedRoutine'];
  selectedRoutine: CoachPreWorkoutBriefingDTO['selectedRoutine'];
  selectedItems: RawRoutineItemRow[];
} {
  const {
    sqlite,
    todayIso,
    sessionKind,
    routinePlan,
    routines,
    itemsByRoutine,
    lastDateByRoutine,
    freshnessByMuscle,
    discomfortByMuscle,
  } = params;

  const routineEvals: RoutineEval[] = routines.map((rt) => {
    const items = itemsByRoutine.get(rt.id) ?? [];
    const lastDate = lastDateByRoutine.get(rt.id) ?? null;
    const daysSinceLast = lastDate ? diffDaysIso(lastDate, todayIso) : null;
    const rotationDays = daysSinceLast ?? 14;

    const primaryMuscles = [...new Set(items.map((it) => it.muscle_group))];
    const primarySet = new Set<MuscleGroup>(primaryMuscles);
    const allMuscleSet = new Set<MuscleGroup>(primaryMuscles);
    for (const it of items) {
      const sec = safeJsonParse<MuscleGroup[]>(it.secondary_muscles_json, []);
      for (const s of sec) allMuscleSet.add(s);
    }
    const allMuscles = [...allMuscleSet];

    const avgFreshness =
      primaryMuscles.length > 0
        ? primaryMuscles.reduce((sum, mg) => sum + (freshnessByMuscle.get(mg)?.freshnessPct ?? 90), 0) /
          primaryMuscles.length
        : 90;

    const fatiguedMuscles = primaryMuscles.filter(
      (mg) => freshnessByMuscle.get(mg)?.status === 'fatigued'
    );
    const fatiguedSecondaryMuscles = allMuscles.filter(
      (mg) => !primarySet.has(mg) && freshnessByMuscle.get(mg)?.status === 'fatigued'
    );

    const severeLabelsSet = new Set<string>();
    const moderateLabelsSet = new Set<string>();
    for (const mg of allMuscles) {
      const info = discomfortByMuscle.get(mg);
      if (!info) continue;
      if (info.severity === 3) {
        for (const lbl of info.labels) severeLabelsSet.add(lbl);
      } else if (info.severity === 2) {
        for (const lbl of info.labels) moderateLabelsSet.add(lbl);
      }
    }

    const cappedRotationDays = Math.min(rotationDays, 14);
    const severePenalty = severeLabelsSet.size > 0 ? 110 : 0;
    const moderatePenalty = moderateLabelsSet.size > 0 ? 25 : 0;
    const score =
      cappedRotationDays * 8 +
      avgFreshness * 0.8 -
      fatiguedMuscles.length * 35 -
      fatiguedSecondaryMuscles.length * 10 -
      severePenalty -
      moderatePenalty;
    return {
      rt,
      daysSinceLast,
      primaryMuscles,
      allMuscles,
      avgFreshness,
      fatiguedMuscles,
      fatiguedSecondaryMuscles,
      severeDiscomfortLabels: [...severeLabelsSet],
      moderateDiscomfortLabels: [...moderateLabelsSet],
      score,
    };
  });
  const evalByRoutineId = new Map(routineEvals.map((ev) => [ev.rt.id, ev]));
  const routineById = new Map(routines.map((r) => [r.id, r]));

  let recommendedRoutine: CoachPreWorkoutBriefingDTO['recommendedRoutine'] = null;

  let seqResolution = null;
  if (routinePlan?.mode === 'fixed_sequence' && routinePlan.sequence.length > 0 && routines.length > 0) {
    const manualWorkoutsAsc = sqlite
      .prepare(
        `SELECT routine_id, date_iso, started_at
         FROM fitness_workouts
         WHERE routine_id IS NOT NULL AND source = 'manual' AND date_iso <= ?
         ORDER BY date_iso ASC, started_at ASC, id ASC`
      )
      .all(todayIso) as Array<{ routine_id: number; date_iso: string; started_at: number }>;

    seqResolution = resolveNextRoutineInSequence({
      sequence: routinePlan.sequence,
      activeRoutineIds: routines.map((r) => r.id),
      workoutsAsc: manualWorkoutsAsc.map((w) => ({
        routineId: w.routine_id,
        dateIso: w.date_iso,
        startedAt: w.started_at,
      })),
      skipPolicy: routinePlan.skipPolicy,
    });
  }

  if (seqResolution) {
    const ev = evalByRoutineId.get(seqResolution.routineId)!;
    const avgFreshRounded = Math.round(ev.avgFreshness);
    const lastCycleName =
      seqResolution.lastCycleRoutineId != null
        ? routineById.get(seqResolution.lastCycleRoutineId)?.name ?? null
        : null;
    const muscleNames = ev.primaryMuscles
      .slice(0, 3)
      .map((mg) => MUSCLE_LABELS[mg] ?? mg)
      .join(', ');

    const seqPrefix = seqResolution.recoveredSkipped
      ? `Pendiente del ciclo (Día ${seqResolution.position}/${seqResolution.length})`
      : lastCycleName
        ? `Día ${seqResolution.position}/${seqResolution.length} tras ${lastCycleName}`
        : `Día ${seqResolution.position}/${seqResolution.length} (inicio de ciclo)`;

    const warningParts: string[] = [];
    if (ev.severeDiscomfortLabels.length > 0) {
      warningParts.push(`molestia alta en ${ev.severeDiscomfortLabels.join(', ')}`);
    }
    if (ev.fatiguedMuscles.length > 0) {
      const fatTxt = ev.fatiguedMuscles
        .map((mg) => `${MUSCLE_LABELS[mg] ?? mg} (${freshnessByMuscle.get(mg)?.freshnessPct ?? 0}%)`)
        .join(', ');
      warningParts.push(`fatiga aguda en ${fatTxt}`);
    } else if (ev.avgFreshness < 55) {
      warningParts.push(`frescura media baja (${avgFreshRounded}%)`);
    }

    let warning: string | null = null;
    let alternativeRoutine: NonNullable<CoachPreWorkoutBriefingDTO['recommendedRoutine']>['alternativeRoutine'] = null;

    if (warningParts.length > 0) {
      const seqSet = new Set(seqResolution.activeSequence);
      const hasSevereDiscomfort = ev.severeDiscomfortLabels.length > 0;
      const hasRealDeloadTrigger = hasSevereDiscomfort || ev.fatiguedMuscles.length > 0;
      const candidates = routineEvals
        .filter(
          (c) =>
            c.rt.id !== ev.rt.id &&
            c.primaryMuscles.length > 0 &&
            c.fatiguedMuscles.length === 0 &&
            c.severeDiscomfortLabels.length === 0 &&
            (hasSevereDiscomfort
              ? c.avgFreshness >= 65
              : c.avgFreshness >= ev.avgFreshness + 15)
        )
        .sort((a, b) => {
          const aInSeq = seqSet.has(a.rt.id) ? 1 : 0;
          const bInSeq = seqSet.has(b.rt.id) ? 1 : 0;
          if (aInSeq !== bInSeq) return bInSeq - aInSeq;
          return b.avgFreshness - a.avgFreshness;
        });

      const bestAlt = candidates[0] ?? null;
      if (bestAlt) {
        const altFresh = Math.round(bestAlt.avgFreshness);
        const altMuscles = bestAlt.primaryMuscles
          .slice(0, 2)
          .map((mg) => MUSCLE_LABELS[mg] ?? mg)
          .join(', ');
        alternativeRoutine = {
          id: bestAlt.rt.id,
          name: bestAlt.rt.name,
          color: bestAlt.rt.color,
          avgFreshnessPct: altFresh,
          reason: `Frescura ${altFresh}%${altMuscles ? ` (${altMuscles})` : ''}`,
        };
      }

      const actionHint = hasRealDeloadTrigger
        ? 'con la descarga sugerida'
        : 'moderando el volumen o intensidad';
      warning = `Toca ${ev.rt.name} por orden, pero hay ${warningParts.join(' y ')}. Puedes hacerla ${actionHint}${
        bestAlt ? ` o adelantar ${bestAlt.rt.name} (${Math.round(bestAlt.avgFreshness)}% fresco)` : ''
      }.`;
    }

    recommendedRoutine = {
      id: ev.rt.id,
      name: ev.rt.name,
      color: ev.rt.color,
      daysSinceLast: ev.daysSinceLast,
      reason: `${seqPrefix} · frescura media ${avgFreshRounded}%${muscleNames ? ` (${muscleNames})` : ''}.`,
      mode: 'fixed_sequence',
      sequencePosition: seqResolution.position,
      sequenceLength: seqResolution.length,
      recoveredSkipped: seqResolution.recoveredSkipped,
      warning,
      alternativeRoutine,
    };
  } else {
    let bestEval: RoutineEval | null = null;
    for (const ev of routineEvals) {
      if (!bestEval) {
        bestEval = ev;
        continue;
      }
      const evHasSevere = ev.severeDiscomfortLabels.length > 0;
      const bestHasSevere = bestEval.severeDiscomfortLabels.length > 0;
      if (bestHasSevere && !evHasSevere) {
        bestEval = ev;
      } else if (evHasSevere === bestHasSevere && ev.score > bestEval.score) {
        bestEval = ev;
      }
    }
    if (bestEval) {
      const muscleNames = bestEval.primaryMuscles
        .slice(0, 3)
        .map((mg) => MUSCLE_LABELS[mg] ?? mg)
        .join(', ');
      const lastTxt =
        bestEval.daysSinceLast === null
          ? 'rutina aún sin estrenar'
          : bestEval.daysSinceLast === 0
            ? 'entrenada hoy'
            : `hace ${bestEval.daysSinceLast} día${bestEval.daysSinceLast === 1 ? '' : 's'}`;

      const warningParts: string[] = [];
      if (bestEval.severeDiscomfortLabels.length > 0) {
        warningParts.push(`molestia alta en ${bestEval.severeDiscomfortLabels.join(', ')}`);
      } else if (bestEval.moderateDiscomfortLabels.length > 0) {
        warningParts.push(`molestia moderada en ${bestEval.moderateDiscomfortLabels.join(', ')}`);
      }
      if (bestEval.fatiguedMuscles.length > 0) {
        const fatTxt = bestEval.fatiguedMuscles
          .map((mg) => `${MUSCLE_LABELS[mg] ?? mg} (${freshnessByMuscle.get(mg)?.freshnessPct ?? 0}%)`)
          .join(', ');
        warningParts.push(`fatiga aguda en ${fatTxt}`);
      } else if (bestEval.fatiguedSecondaryMuscles.length > 0) {
        const fatSecTxt = bestEval.fatiguedSecondaryMuscles
          .map((mg) => `${MUSCLE_LABELS[mg] ?? mg} (${freshnessByMuscle.get(mg)?.freshnessPct ?? 0}%)`)
          .join(', ');
        warningParts.push(`fatiga en secundarios (${fatSecTxt})`);
      }

      let warning: string | null = null;
      let alternativeRoutine: NonNullable<CoachPreWorkoutBriefingDTO['recommendedRoutine']>['alternativeRoutine'] = null;
      if (warningParts.length > 0) {
        const cleanCandidates = routineEvals
          .filter(
            (c) =>
              c.rt.id !== bestEval!.rt.id &&
              c.primaryMuscles.length > 0 &&
              c.fatiguedMuscles.length === 0 &&
              c.severeDiscomfortLabels.length === 0 &&
              c.moderateDiscomfortLabels.length === 0
          )
          .sort((a, b) => b.score - a.score);
        const bestAlt = cleanCandidates[0] ?? null;
        if (bestAlt) {
          const altFresh = Math.round(bestAlt.avgFreshness);
          const altMuscles = bestAlt.primaryMuscles
            .slice(0, 2)
            .map((mg) => MUSCLE_LABELS[mg] ?? mg)
            .join(', ');
          alternativeRoutine = {
            id: bestAlt.rt.id,
            name: bestAlt.rt.name,
            color: bestAlt.rt.color,
            avgFreshnessPct: altFresh,
            reason: `Frescura ${altFresh}%${altMuscles ? ` (${altMuscles})` : ''}`,
          };
        }
        warning = `${bestEval.rt.name} tiene ${warningParts.join(' y ')}.${
          bestAlt ? ` Alternativa más limpia: ${bestAlt.rt.name} (${Math.round(bestAlt.avgFreshness)}% fresco).` : ''
        }`;
      }

      recommendedRoutine = {
        id: bestEval.rt.id,
        name: bestEval.rt.name,
        color: bestEval.rt.color,
        daysSinceLast: bestEval.daysSinceLast,
        reason: `${lastTxt} · frescura media ${Math.round(bestEval.avgFreshness)}%${muscleNames ? ` (${muscleNames})` : ''}.`,
        mode: 'free_freshness',
        sequencePosition: null,
        sequenceLength: null,
        recoveredSkipped: false,
        warning,
        alternativeRoutine,
      };
    }
  }

  const chosenRoutineMeta =
    (params.routineId != null ? routines.find((r) => r.id === params.routineId) : null) ??
    (recommendedRoutine ? routines.find((r) => r.id === recommendedRoutine.id) ?? null : null);

  const selectedRoutine: CoachPreWorkoutBriefingDTO['selectedRoutine'] =
    sessionKind === 'indoor_climbing'
      ? null
      : chosenRoutineMeta
        ? {
            id: chosenRoutineMeta.id,
            name: chosenRoutineMeta.name,
            color: chosenRoutineMeta.color,
            daysSinceLast: lastDateByRoutine.has(chosenRoutineMeta.id)
              ? diffDaysIso(lastDateByRoutine.get(chosenRoutineMeta.id)!, todayIso)
              : null,
          }
        : null;

  const selectedItems = selectedRoutine ? itemsByRoutine.get(selectedRoutine.id) ?? [] : [];

  return { recommendedRoutine, selectedRoutine, selectedItems };
}
