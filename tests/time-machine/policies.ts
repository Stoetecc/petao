import { round2 } from '../../src/shared/math.js';
import { parseLocalDateTimeIsoToUnixInTz } from '../../src/server/utils/time.js';
import {
  applyStrengthWorkoutImpulse,
  performClimbingSession,
  performStrengthExerciseBlock,
} from './plant-biomechanics.js';
import type {
  AthletePolicy,
  AthletePolicyContext,
  SimulatedSetRecord,
  SimulatedWorkoutRecord,
} from './types.js';

function defaultStartEnd(dateIso: string, durationMin: number, timeZone: string): [number, number] {
  const startedAt =
    parseLocalDateTimeIsoToUnixInTz(`${dateIso}T18:00:00`, timeZone) ??
    Math.floor(Date.parse(`${dateIso}T17:00:00Z`) / 1000);
  return [startedAt, startedAt + durationMin * 60];
}

function buildStrengthWorkout(
  ctx: AthletePolicyContext,
  opts: {
    routineSlug: string;
    overrideRir?: number;
    overrideWeightMult?: number;
    overrideSets?: number;
    followControllerTargets?: boolean;
  }
): SimulatedWorkoutRecord {
  const rt = ctx.routines.find((r) => r.slug === opts.routineSlug) ?? ctx.routines[0]!;
  const allSets: SimulatedSetRecord[] = [];
  const targetsByName = new Map(
    (ctx.controller?.preWorkout.exerciseTargets ?? []).map((t) => [t.exerciseName, t])
  );

  for (const item of rt.items) {
    const ex = ctx.exerciseCatalog.get(item.exerciseSlug);
    if (!ex) continue;
    const prev = ctx.state.lastSessionByExercise.get(ex.slug);
    const ctrlTarget = opts.followControllerTargets ? targetsByName.get(ex.name) : undefined;

    let baseWeight: number;
    if (ctrlTarget?.recommendedWeightKg != null && ctrlTarget.recommendedWeightKg > 0) {
      baseWeight = ctrlTarget.recommendedWeightKg;
    } else if (prev) {
      baseWeight = prev.weightKg;
    } else if (ex.loadMode === 'assisted') {
      baseWeight = 20;
    } else if (ex.loadMode === 'custom_number') {
      baseWeight = 6;
    } else if (ex.loadMode === 'bodyweight') {
      baseWeight = 0;
    } else {
      baseWeight = round2((ex.baseTrue1RmKg * 0.72) / 1.25) * 1.25;
    }

    const weightKg = opts.overrideWeightMult
      ? Math.max(0, round2(baseWeight * opts.overrideWeightMult))
      : baseWeight;
    const targetRir =
      opts.overrideRir !== undefined
        ? opts.overrideRir
        : (ctrlTarget?.recommendedRir ?? 2);
    const targetSets = opts.overrideSets ?? item.targetSets;

    const blockSets = performStrengthExerciseBlock({
      state: ctx.state,
      ex,
      targetSets,
      targetWeightKg: weightKg,
      targetRir,
      rirReportingMode: ctx.config.rirReportingMode,
      rng: ctx.rng,
    });
    allSets.push(...blockSets);

    if (blockSets.length > 0) {
      const last = blockSets[0]!;
      ctx.state.lastSessionByExercise.set(ex.slug, {
        weightKg: last.weightKg,
        reps: last.reps,
      });
    }
  }

  const { loadScore, difficulty } = applyStrengthWorkoutImpulse({
    state: ctx.state,
    sets: allSets,
    exerciseCatalog: ctx.exerciseCatalog,
  });

  const durationMinutes = Math.max(35, Math.min(95, 22 + allSets.length * 3));
  const [startedAt, finishedAt] = defaultStartEnd(ctx.dateIso, durationMinutes, ctx.config.timeZone);

  return {
    dateIso: ctx.dateIso,
    startedAt,
    finishedAt,
    durationMinutes,
    routineSlug: rt.slug,
    name: rt.name,
    activityKind: 'strength',
    source: 'manual',
    exerciseType: 'strength',
    perceivedDifficulty: difficulty,
    preWorkout: ctx.directive.tags.includes('pre_workout'),
    caloriesKcal: Math.round(loadScore * 6.5 + durationMinutes * 2.5),
    avgHrBpm: Math.round(118 + Math.min(32, ctx.state.systemicFatigue * 10)),
    distanceMeters: null,
    elevationGainMeters: null,
    steps: null,
    sets: allSets,
    climbingRoutes: [],
  };
}

function buildClimbingWorkout(ctx: AthletePolicyContext): SimulatedWorkoutRecord {
  const { routes, loadScore } = performClimbingSession({ state: ctx.state, rng: ctx.rng });
  const durationMinutes = ctx.rng.nextInt(55, 85);
  const [startedAt, finishedAt] = defaultStartEnd(ctx.dateIso, durationMinutes, ctx.config.timeZone);
  return {
    dateIso: ctx.dateIso,
    startedAt,
    finishedAt,
    durationMinutes,
    routineSlug: null,
    name: 'Boulder indoor',
    activityKind: 'indoor_climbing',
    source: 'manual',
    exerciseType: 'bouldering',
    perceivedDifficulty: 'hard',
    preWorkout: ctx.directive.tags.includes('pre_workout'),
    caloriesKcal: Math.round(loadScore * 5.2 + durationMinutes * 2.8),
    avgHrBpm: 126,
    distanceMeters: null,
    elevationGainMeters: null,
    steps: null,
    sets: [],
    climbingRoutes: routes,
  };
}

function buildCardioWorkout(ctx: AthletePolicyContext): SimulatedWorkoutRecord {
  const durationMinutes = ctx.rng.nextInt(32, 52);
  const distanceMeters = Math.round(durationMinutes * 155);
  const [startedAt, finishedAt] = defaultStartEnd(ctx.dateIso, durationMinutes, ctx.config.timeZone);
  return {
    dateIso: ctx.dateIso,
    startedAt,
    finishedAt,
    durationMinutes,
    routineSlug: null,
    name: 'Carrera por parque',
    activityKind: 'other',
    source: 'google_health',
    exerciseType: 'RUNNING',
    perceivedDifficulty: 'just_right',
    preWorkout: false,
    caloriesKcal: Math.round(durationMinutes * 9.8),
    avgHrBpm: 148,
    distanceMeters,
    elevationGainMeters: ctx.rng.nextInt(35, 110),
    steps: Math.round(distanceMeters * 1.15),
    sets: [],
    climbingRoutes: [],
  };
}

function nextRoutineSlug(ctx: AthletePolicyContext): string {
  const rt = ctx.routines[ctx.state.routineCursor % ctx.routines.length]!;
  ctx.state.routineCursor += 1;
  return rt.slug;
}

export const POLICIES: Record<string, AthletePolicy> = {
  /** Obedece a PreWorkoutBriefing en lazo cerrado */
  compliant: {
    id: 'compliant',
    decideWorkout(ctx) {
      if (ctx.directive.forceRest || ctx.directive.illnessReported) return null;
      if (ctx.directive.forceClimbing) return buildClimbingWorkout(ctx);
      if (ctx.directive.forceCardio) return buildCardioWorkout(ctx);
      const isTrainingDay = ctx.weekday === 0 || ctx.weekday === 2 || ctx.weekday === 4 || ctx.weekday === 5;
      if (!isTrainingDay) return null;

      const light = ctx.controller?.preWorkout.trafficLight ?? 'green';
      if (light === 'red' && ctx.controller?.preWorkout.trafficReason.toLowerCase().includes('enfermo')) {
        return null;
      }

      const recName = ctx.controller?.preWorkout.recommendedRoutine?.name;
      const slug =
        ctx.routines.find((r) => r.name === recName)?.slug ?? nextRoutineSlug(ctx);
      return buildStrengthWorkout(ctx, {
        routineSlug: slug,
        followControllerTargets: true,
        overrideRir: light === 'red' ? 3 : light === 'amber' ? 2.5 : undefined,
      });
    },
  },

  /** Ignora semáforos y abusa del fallo muscular (A1 / gemelo terco A2) */
  stubborn_overreacher: {
    id: 'stubborn_overreacher',
    decideWorkout(ctx) {
      if (ctx.directive.forceRest) return null;
      const isHeavyBlock = ctx.dayIndex >= 28;
      const isTrainingDay = isHeavyBlock
        ? ctx.weekday !== 6 // 6 días/semana durante sobreentrenamiento
        : ctx.weekday === 0 || ctx.weekday === 2 || ctx.weekday === 4 || ctx.weekday === 5;
      if (!isTrainingDay) return null;
      const slug = nextRoutineSlug(ctx);
      return buildStrengthWorkout(ctx, {
        routineSlug: slug,
        overrideRir: isHeavyBlock ? 0 : 1.5,
        overrideSets: isHeavyBlock ? 4 : 3,
        overrideWeightMult: isHeavyBlock ? 1.015 : 1.0,
      });
    },
  },

  /** Reentrada prudente (-7.5 %, RIR 3) tras episodio viral (A3) */
  illness_ramp_back: {
    id: 'illness_ramp_back',
    decideWorkout(ctx) {
      if (ctx.directive.forceRest || ctx.directive.illnessReported) return null;
      const isTrainingDay = ctx.weekday === 0 || ctx.weekday === 2 || ctx.weekday === 4;
      if (!isTrainingDay) return null;
      const slug = nextRoutineSlug(ctx);
      if (ctx.state.reentrySessionsRemaining > 0) {
        ctx.state.reentrySessionsRemaining -= 1;
        return buildStrengthWorkout(ctx, {
          routineSlug: slug,
          overrideRir: 3,
          overrideWeightMult: 0.925,
        });
      }
      return buildStrengthWorkout(ctx, { routineSlug: slug, overrideRir: 1.5 });
    },
  },

  /** Híbrido fuerza (3x) + boulder indoor (2x) con choques < 24 h (A6) */
  hybrid_climber: {
    id: 'hybrid_climber',
    decideWorkout(ctx) {
      if (ctx.directive.forceRest || ctx.directive.illnessReported) return null;
      if (ctx.directive.forceCardio) return buildCardioWorkout(ctx);
      // Lunes: Empuje, Martes: Boulder, Miércoles: Tirón (<24h post-boulder), Viernes: Pierna, Sábado: Boulder
      if (ctx.weekday === 0) return buildStrengthWorkout(ctx, { routineSlug: 'push', overrideRir: 2 });
      if (ctx.weekday === 1 || ctx.weekday === 5) return buildClimbingWorkout(ctx);
      if (ctx.weekday === 2) return buildStrengthWorkout(ctx, { routineSlug: 'pull', overrideRir: 2 });
      if (ctx.weekday === 4) return buildStrengthWorkout(ctx, { routineSlug: 'legs', overrideRir: 2 });
      return null;
    },
  },

  /** Onda de volumen controlada por directive.targetSetsOverride (A7 / MC3) */
  volume_wave: {
    id: 'volume_wave',
    decideWorkout(ctx) {
      if (ctx.directive.forceRest) return null;
      const isTrainingDay = ctx.weekday === 0 || ctx.weekday === 2 || ctx.weekday === 4 || ctx.weekday === 5;
      if (!isTrainingDay) return null;
      const slug = nextRoutineSlug(ctx);
      return buildStrengthWorkout(ctx, {
        routineSlug: slug,
        overrideSets: ctx.directive.targetSetsOverride ?? 3,
        overrideRir: 1.5,
      });
    },
  },

  /** Entreno estable con ruido nulo para calibración Monte Carlo (MC1) */
  null_noise: {
    id: 'null_noise',
    decideWorkout(ctx) {
      if (ctx.directive.forceRest) return null;
      const isTrainingDay = ctx.weekday === 0 || ctx.weekday === 2 || ctx.weekday === 4;
      if (!isTrainingDay) return null;
      return buildStrengthWorkout(ctx, { routineSlug: nextRoutineSlug(ctx), overrideRir: 2 });
    },
  },
};
