import crypto from 'node:crypto';
import {
  getWeekdayMondayFirstInTz,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../../src/server/utils/time.js';
import { WrappedService } from '../../src/server/services/wrapped.js';
import { probeControllerAtDay, runWeeklyScientistProbe } from './controller-probe.js';
import {
  createTimeMachineDb,
  insertExecutedWorkout,
  insertMorningObservations,
} from './db-harness.js';
import {
  computeTrueExercise1RmKg,
  createInitialLatentState,
  decayBiomechanicsOneDay,
} from './plant-biomechanics.js';
import { evolveMorningBiometrics } from './plant-biometrics.js';
import { SeededRng } from './rng.js';
import type {
  CausalCheckResult,
  ControllerDaySnapshot,
  DayTraceRecord,
  ScenarioSpec,
  SimulationTrace,
} from './types.js';

function scanNumericHygiene(value: unknown, pathPrefix: string, errors: string[], depth = 0): void {
  if (depth > 8 || errors.length >= 25) return;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      errors.push(`${pathPrefix}: valor no finito (${String(value)})`);
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      scanNumericHygiene(value[i], `${pathPrefix}[${i}]`, errors, depth + 1);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      scanNumericHygiene(v, `${pathPrefix}.${k}`, errors, depth + 1);
    }
  }
}

function buildCausalFingerprint(snap: ControllerDaySnapshot) {
  return {
    readiness: snap.analytics.readiness,
    assimilationStatus: snap.analytics.presets.assimilation.status,
    trainingAcwr: snap.analytics.presets.assimilation.trainingAcwr,
    bodyEma: snap.bodyTelemetry.weightKinetics.latestEmaWeightKg,
    bodyWeeklyRate: snap.bodyTelemetry.weightKinetics.weeklyRateKg,
    plateau: snap.bodyTelemetry.plateau,
    inferredIntakeRange: snap.bodyTelemetry.energyFlux28d.inferredIntakeRange,
    healthReadiness: snap.healthTelemetry.autonomicSnapshot.readiness.score,
    trafficLight: snap.preWorkout.trafficLight,
    trafficReason: snap.preWorkout.trafficReason,
    progressionActions: snap.preWorkout.exerciseTargets.map((t) => ({
      ex: t.exerciseId,
      act: t.progressionAction,
      w: t.recommendedWeightKg,
      r: t.recommendedReps,
    })),
    muscleFreshness: snap.preWorkout.muscleFreshness.map((m) => ({
      mg: m.muscleGroup,
      pct: m.freshnessPct,
      s7: m.effectiveSets7d,
    })),
    bannerSlots: snap.banner.custom.map((c) => ({ id: c.id, val: c.value })),
  };
}

function diffFingerprints(
  expected: Record<string, unknown>,
  actual: Record<string, unknown>,
  prefix = ''
): string[] {
  const diffs: string[] = [];
  const keys = new Set([...Object.keys(expected), ...Object.keys(actual)]);
  for (const k of keys) {
    const p = prefix ? `${prefix}.${k}` : k;
    const ev = expected[k];
    const av = actual[k];
    if (ev === av) continue;
    if (ev && av && typeof ev === 'object' && typeof av === 'object') {
      diffs.push(
        ...diffFingerprints(
          ev as Record<string, unknown>,
          av as Record<string, unknown>,
          p
        )
      );
    } else {
      diffs.push(`${p}: causal=${JSON.stringify(ev)} vs replay=${JSON.stringify(av)}`);
    }
    if (diffs.length >= 12) break;
  }
  return diffs;
}

export function runScenario(spec: ScenarioSpec): SimulationTrace {
  const startedMs = Date.now();
  const rng = new SeededRng(spec.config.seed);
  const dbCtx = createTimeMachineDb(spec.config, spec.dbPath ?? ':memory:');

  try {
    const state = createInitialLatentState({
      startDateIso: spec.config.startDateIso,
      baselineHrvMs: spec.config.baselineHrvMs,
      baselineRhrBpm: spec.config.baselineRhrBpm,
      initialLeanMassKg: spec.config.initialLeanMassKg,
      initialFatMassKg: spec.config.initialFatMassKg,
      exercises: [...dbCtx.exerciseBySlug.values()],
    });

    const days: DayTraceRecord[] = [];
    const hygieneErrors: string[] = [];
    const checkpointFingerprints = new Map<
      string,
      { nowEpochSec: number; fp: ReturnType<typeof buildCausalFingerprint> }
    >();
    const checkpointSet = new Set(spec.causalCheckpoints);
    const scientistStats = {
      hypothesesCreated: 0,
      confirmedCount: 0,
      refutedCount: 0,
      playbookEntries: [] as Array<{ slug: string; title: string; status: string }>,
    };

    let prevWorkoutLoad = 0;
    let prevWorkoutKind: string | null = null;
    let prevDayTags: string[] = [];
    let lastSnapshot: ControllerDaySnapshot | null = null;
    let wrappedCheck: SimulationTrace['wrappedCheck'] = null;

    const birthYear = Number(spec.config.birthDateIso.slice(0, 4));
    const squatDef = dbCtx.exerciseBySlug.get('back_squat')!;
    const benchDef = dbCtx.exerciseBySlug.get('bench_barbell')!;

    for (let dayIndex = 0; dayIndex < spec.config.horizonDays; dayIndex += 1) {
      const dateIso = shiftDateIso(spec.config.startDateIso, dayIndex);
      const morningEpoch =
        parseLocalDateTimeIsoToUnixInTz(`${dateIso}T08:00:00`, spec.config.timeZone) ??
        1_767_225_600 + dayIndex * 86_400;
      const probeEpoch =
        parseLocalDateTimeIsoToUnixInTz(`${dateIso}T17:30:00`, spec.config.timeZone) ??
        morningEpoch + 34_200;
      const weekday = getWeekdayMondayFirstInTz(morningEpoch, spec.config.timeZone);
      const currentYear = Number(dateIso.slice(0, 4));
      const ageYears = Math.max(18, currentYear - birthYear);

      state.dayIndex = dayIndex;
      state.dateIso = dateIso;

      const directive = spec.directiveForDay(dayIndex, dateIso, weekday, rng);

      if (dayIndex > 0) {
        decayBiomechanicsOneDay(state, directive.exogenousStrengthDriftRatePerDay ?? 0);
      }

      const obs = evolveMorningBiometrics({
        state,
        dateIso,
        weekday,
        directive,
        prevDayTags,
        baselineHrvMs: spec.config.baselineHrvMs,
        baselineRhrBpm: spec.config.baselineRhrBpm,
        sleepGoalMinutes: spec.config.sleepGoalMinutes,
        heightCm: spec.config.heightCm,
        sex: spec.config.sex,
        ageYears,
        watchBiasPct: spec.config.watchBiasPct,
        watchDropoutProb: spec.config.watchDropoutProb,
        scaleWeighInProb: spec.config.scaleWeighInProb,
        hasMenstrualCycle: spec.config.hasMenstrualCycle,
        timeZone: spec.config.timeZone,
        prevWorkoutLoad,
        prevWorkoutKind,
        rng,
      });

      insertMorningObservations(dbCtx, obs, morningEpoch);

      const isCheckpoint = checkpointSet.has(dayIndex);
      const isLastDay = dayIndex === spec.config.horizonDays - 1;
      const isReentryWindow = state.reentrySessionsRemaining > 0;
      const isCompliantTrainingDay =
        spec.policy.id === 'compliant' && (weekday === 0 || weekday === 2 || weekday === 4 || weekday === 5);
      const needsFullProbe =
        isCheckpoint || isLastDay || directive.illnessReported || isReentryWindow || dayIndex % 7 === 0;
      const shouldProbe = needsFullProbe || isCompliantTrainingDay;

      let snap: ControllerDaySnapshot | null = null;
      if (shouldProbe) {
        snap = probeControllerAtDay({
          ctx: dbCtx,
          plantConfig: spec.config,
          todayIso: dateIso,
          nowEpochSec: probeEpoch,
          analyticsWindow: isLastDay || isCheckpoint ? '90d' : '30d',
          includeAudit: isLastDay || (Boolean(spec.runWeeklyAudit) && weekday === 6),
          includeClimbingBriefing: Boolean(needsFullProbe && spec.config.includeClimbingRoutes && weekday === 1),
          lightMode: !needsFullProbe,
        });
        if (needsFullProbe) {
          lastSnapshot = snap;
          scanNumericHygiene(snap.analytics.readiness, `${dateIso}.readiness`, hygieneErrors);
          scanNumericHygiene(snap.bodyTelemetry.weightKinetics, `${dateIso}.body.kinetics`, hygieneErrors);
          scanNumericHygiene(snap.bodyTelemetry.energyFlux28d, `${dateIso}.body.energy`, hygieneErrors);
        }
        scanNumericHygiene(snap.preWorkout.muscleFreshness, `${dateIso}.pre.freshness`, hygieneErrors);
      }

      if (spec.runWeeklyScientist && dayIndex >= 28 && weekday === 6) {
        const sc = runWeeklyScientistProbe({
          ctx: dbCtx,
          plantConfig: spec.config,
          todayIso: dateIso,
          nowEpochSec: probeEpoch,
        });
        scientistStats.hypothesesCreated += sc.discoveredCount;
        scientistStats.confirmedCount += sc.confirmedCount;
        scientistStats.refutedCount += sc.refutedCount;
      }

      if (spec.config.wrappedCheckYear && dateIso === `${spec.config.wrappedCheckYear + 1}-01-02`) {
        const wrappedSvc = new WrappedService(
          dbCtx.sqlite,
          dbCtx.settings,
          undefined,
          undefined,
          spec.config.timeZone
        );
        const wStatus = wrappedSvc.getStatus(new Date(`${dateIso}T12:00:00Z`));
        wrappedCheck = {
          year: spec.config.wrappedCheckYear,
          totalWorkouts: (dbCtx.sqlite
            .prepare(`SELECT COUNT(*) AS c FROM fitness_workouts WHERE date_iso LIKE ?`)
            .get(`${spec.config.wrappedCheckYear}-%`) as { c: number }).c,
          bestWeeklyStreak: wStatus.showNewYearBanner ? 1 : 0,
        };
      }

      const workout = spec.policy.decideWorkout({
        dayIndex,
        dateIso,
        weekday,
        directive,
        state,
        observation: obs,
        controller: snap,
        config: spec.config,
        rng,
        exerciseCatalog: dbCtx.exerciseBySlug,
        routines: dbCtx.routines,
      });

      if (workout) {
        insertExecutedWorkout(dbCtx, workout);
        prevWorkoutLoad = workout.durationMinutes * 0.9;
        prevWorkoutKind = workout.activityKind;
      } else {
        prevWorkoutLoad = 0;
        prevWorkoutKind = null;
      }
      prevDayTags = directive.tags;

      // Checkpoint causal al cierre del día (23:59 local, DESPUÉS del entreno de las 18:00)
      if (isCheckpoint) {
        const endOfDayEpoch =
          parseLocalDateTimeIsoToUnixInTz(`${dateIso}T23:59:00`, spec.config.timeZone) ??
          probeEpoch + 23_340;
        const eodSnap = probeControllerAtDay({
          ctx: dbCtx,
          plantConfig: spec.config,
          todayIso: dateIso,
          nowEpochSec: endOfDayEpoch,
          analyticsWindow: '90d',
        });
        checkpointFingerprints.set(dateIso, {
          nowEpochSec: endOfDayEpoch,
          fp: buildCausalFingerprint(eodSnap),
        });
      }

      const progressionActions: Record<string, string> = {};
      if (snap) {
        for (const t of snap.preWorkout.exerciseTargets) {
          progressionActions[t.exerciseName] = t.progressionAction;
        }
      }

      const regressionExercises = snap?.analytics
        ? snap.analytics.presets.strengthVolume.exerciseTrends
            .filter((e) => e.trend === 'retroceso')
            .map((e) => e.name)
        : [];

      days.push({
        dayIndex,
        dateIso,
        trueWeightKg: Math.round((state.leanMassKg + state.fatMassKg) * 100) / 100,
        scaleWeightKg: obs.bodyMetric?.weightKg ?? null,
        emaWeightKg: snap?.bodyTelemetry?.weightKinetics.latestEmaWeightKg ?? null,
        trueSystemicFatigue: Math.round(state.systemicFatigue * 1000) / 1000,
        trueSquat1RmKg: computeTrueExercise1RmKg(state, squatDef),
        trueBench1RmKg: computeTrueExercise1RmKg(state, benchDef),
        readinessScore: snap?.analytics?.readiness.score ?? null,
        trafficLight: snap?.preWorkout.trafficLight ?? null,
        assimilationStatus: snap?.analytics?.presets.assimilation.status ?? null,
        activeSignalIds: snap?.analytics ? snap.analytics.signals.map((s) => s.id) : [],
        plateauActive: Boolean(snap?.bodyTelemetry?.plateau),
        inferredIntakeRange: snap?.bodyTelemetry?.energyFlux28d.inferredIntakeRange ?? null,
        workoutKind: workout?.activityKind ?? null,
        workoutName: workout?.name ?? null,
        regressionExercises,
        progressionActions,
      });
    }

    // Teorema de No-Clarividencia Causal: re-evaluar cada checkpoint cuando la BD ya contiene TODO el futuro
    const causalChecks: CausalCheckResult[] = [];
    for (const [checkpointIso, saved] of checkpointFingerprints.entries()) {
      const replay = probeControllerAtDay({
        ctx: dbCtx,
        plantConfig: spec.config,
        todayIso: checkpointIso,
        nowEpochSec: saved.nowEpochSec,
        analyticsWindow: '90d',
      });
      const replayFp = buildCausalFingerprint(replay);
      const diffs = diffFingerprints(
        saved.fp as unknown as Record<string, unknown>,
        replayFp as unknown as Record<string, unknown>
      );
      causalChecks.push({
        checkpointDateIso: checkpointIso,
        passed: diffs.length === 0,
        diffs,
      });
    }

    const pbRows = dbCtx.sqlite
      .prepare('SELECT slug, title, status FROM coach_playbook ORDER BY id ASC')
      .all() as Array<{ slug: string; title: string; status: string }>;
    scientistStats.playbookEntries = pbRows;

    const finalVolumeCurves = (lastSnapshot?.analytics.v2?.muscleVolumeCurves ?? []).map((c) => ({
      muscleGroup: c.muscleGroup,
      status: c.status,
      sweetSpotMinSets: c.sweetSpotMinSets,
      sweetSpotMaxSets: c.sweetSpotMaxSets,
    }));

    const digestPayload = JSON.stringify({
      days: days.map((d) => [d.dateIso, d.scaleWeightKg, d.readinessScore, d.trafficLight]),
      pb: pbRows,
    });
    const digestSha256 = crypto.createHash('sha256').update(digestPayload).digest('hex');

    return {
      scenarioId: spec.id,
      title: spec.title,
      seed: spec.config.seed,
      days,
      elapsedMs: Date.now() - startedMs,
      digestSha256,
      hygieneErrors,
      causalChecks,
      scientistStats,
      finalVolumeCurves,
      finalAudit: lastSnapshot?.routineAudit ?? null,
      finalEnergyFlux: lastSnapshot
        ? {
            inferredIntakeKcal: lastSnapshot.bodyTelemetry.energyFlux28d.inferredIntakeKcal,
            inferredIntakeRange: lastSnapshot.bodyTelemetry.energyFlux28d.inferredIntakeRange,
            watchUncertaintyPct: lastSnapshot.bodyTelemetry.energyFlux28d.watchUncertaintyPct,
          }
        : null,
      wrappedCheck,
      finalState: state,
      lastSnapshot,
    };
  } finally {
    dbCtx.close();
  }
}
