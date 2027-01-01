import type Database from 'better-sqlite3';
import {
  getLocalizedDiscomfortZoneLabel,
  getLocalizedMuscleGroupLabel,
} from '../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../shared/i18n.js';
import { round1, round2, safeJsonParse } from '../../../shared/math.js';
import {
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  getAffectedMusclesForDiscomforts,
} from '../../../shared/checkins.js';
import type {
  CoachPreWorkoutBriefingDTO,
  CoachPreWorkoutDiscomfortAlertDTO,
  CoachPreWorkoutLlmAdviceDTO,
  DailyCheckinDTO,
  DailyDiscomfortMap,
  DiscomfortSeverity,
  MuscleGroup,
} from '../../../shared/types.js';
import {
  daysDistanceIso,
  getHourInTz,
  getTodayIsoMadrid,
  nowUnix,
  parseLocalDateTimeIsoToUnixInTz,
  shiftDateIso,
} from '../../utils/time.js';
import {
  buildCoachPresetsAnalytics,
  buildDayFeatureMap,
  computeRobustZScore,
  computeWorkoutLoadScore,
} from '../analytics/index.js';
import { classifyWorkoutActivity } from '../fitness.js';
import type { LlmClient } from '../llm-client.js';
import { localizePlaybookEntry } from './playbook-i18n.js';
import { listPlaybookEntries } from './playbook-store.js';
import { filterApplicablePlaybookRulesForSession } from './scientist.js';
import { formatAthleteIdentity, UNTRUSTED_DATA_GUARD } from './prompts.js';
import { numberCheck } from './validate.js';
import { buildClimbingPreWorkoutContext } from './pre-workout-climbing.js';
import { evaluateDeloadSuggestion } from './deload-advisor.js';
import {
  buildExerciseTargetsForRoutine,
  computeMuscleFreshness,
  evaluateTrafficLight,
  MUSCLE_LABELS,
  type RawRoutineItemRow,
  type RawRoutineRow,
} from './pre-workout-planning.js';
import {
  selectRecommendedAndChosenRoutine,
  type RoutinePlanConfig,
} from './pre-workout-routine-selector.js';
import {
  computeContextHash,
  findCachedCoachRun,
  type PreWorkoutDataset,
} from './workout-briefing-cache.js';

export type { PreWorkoutDataset } from './workout-briefing-cache.js';
export type { RoutinePlanConfig } from './pre-workout-routine-selector.js';
export { buildPostWorkoutDebrief, generatePostWorkoutDebrief } from './post-workout.js';

function buildPreWorkoutCompactContext(
  base: Omit<
    CoachPreWorkoutBriefingDTO,
    'llmAdvice' | 'llmRunId' | 'llmCached' | 'llmModel' | 'llmMs'
  >
) {
  const isClimbing = base.sessionKind === 'indoor_climbing';
  return {
    fecha: base.dateIso,
    tipoSesion: isClimbing ? 'Escalada indoor' : 'Fuerza',
    semaforo: base.trafficLight,
    motivoSemaforo: base.trafficReason,
    biometria: {
      hrvMs: base.hrvMs,
      hrvZ: base.hrvZ,
      restingHrBpm: base.restingHrBpm,
      restingHrZ: base.restingHrZ,
      ...(base.respiratoryRateBrpm != null ? { respiratoryRateBrpm: base.respiratoryRateBrpm } : {}),
      ...(base.respiratoryRateZ != null ? { respiratoryRateZ: base.respiratoryRateZ } : {}),
      ...(base.skinTempDeviationC != null ? { skinTempDeviationC: base.skinTempDeviationC } : {}),
      ...(base.spo2AvgPct != null ? { spo2AvgPct: base.spo2AvgPct } : {}),
      sleepHours: base.sleepMinutes != null ? round1(base.sleepMinutes / 60) : null,
      acwr: base.acwr,
    },
    rutinaElegida: isClimbing
      ? 'Escalada indoor'
      : base.selectedRoutine?.name ?? base.recommendedRoutine?.name ?? 'Sin rutina',
    ...(!isClimbing && base.recommendedRoutine?.mode === 'fixed_sequence'
      ? {
          cicloFijo: {
            rutinaQueToca: base.recommendedRoutine.name,
            posicion:
              base.recommendedRoutine.sequencePosition != null &&
              base.recommendedRoutine.sequenceLength != null
                ? `${base.recommendedRoutine.sequencePosition}/${base.recommendedRoutine.sequenceLength}`
                : null,
            recuperaPendiente: Boolean(base.recommendedRoutine.recoveredSkipped),
            ...(base.recommendedRoutine.warning ? { aviso: base.recommendedRoutine.warning } : {}),
            ...(base.recommendedRoutine.alternativeRoutine
              ? { alternativaFresca: base.recommendedRoutine.alternativeRoutine.name }
              : {}),
          },
        }
      : {}),
    frescuraMuscular: base.muscleFreshness.map((m) => ({
      musculo: m.label,
      frescuraPct: m.freshnessPct,
      estado: m.status,
      series7d: m.effectiveSets7d,
      solapeEscalada48h: m.recentSecondaryFromClimbing,
    })),
    ...(isClimbing
      ? { contextoEscalada: base.climbingContext }
      : {
          objetivosPorEjercicio: base.exerciseTargets.slice(0, 8).map((t) => ({
            ejercicio: t.exerciseName,
            ultimaMarca:
              t.lastWeightKg != null && t.lastReps != null ? `${t.lastWeightKg}kg x ${t.lastReps}` : 'nuevo',
            accion: t.progressionAction,
            objetivo:
              t.recommendedWeightKg != null && t.recommendedReps != null
                ? `${t.recommendedWeightKg}kg x ${t.recommendedReps}`
                : `${t.recommendedReps ?? '-'} reps`,
            ...(t.recommendedRir != null ? { rirObjetivo: t.recommendedRir } : {}),
          })),
        }),
    ...(base.deloadSuggestion
      ? {
          sugerenciaDescarga: {
            nivel: base.deloadSuggestion.level,
            razones: base.deloadSuggestion.reasons,
          },
        }
      : {}),
    reglasPlaybookActivas: base.activePlaybookRules.map((r) => r.statement),
    ...(base.dailyCheckin
      ? {
          checkinHoy: {
            energiaSobre5:
              base.dailyCheckin.energyScore != null ? `${base.dailyCheckin.energyScore}/5` : null,
            estresSobre5:
              base.dailyCheckin.stressScore != null ? `${base.dailyCheckin.stressScore}/5` : null,
            tags: base.dailyCheckin.tags,
            discomforts: base.dailyCheckin.discomforts,
          },
        }
      : {}),
    ...(base.discomfortAlerts && base.discomfortAlerts.length > 0
      ? {
          molestiasActivas: base.discomfortAlerts.map((a) => ({
            zona: a.label,
            severidadSobre3: `${a.severity}/3`,
            afectaRutina: a.affectsSelectedRoutine,
            recomendacion: a.recommendation,
          })),
        }
      : {}),
  };
}

export function buildPreWorkoutBriefing(params: {
  sqlite: Database.Database;
  dataset: PreWorkoutDataset;
  routineId?: number | null;
  sessionKind?: 'strength' | 'indoor_climbing';
  routinePlan?: RoutinePlanConfig;
  model?: string;
  timeZone: string;
  locale?: AppLocale;
  nowEpochSec?: number;
}): CoachPreWorkoutBriefingDTO {
  const { sqlite, dataset, timeZone } = params;
  const sessionKind: 'strength' | 'indoor_climbing' =
    params.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength';
  const todayIso = dataset.todayIso || getTodayIsoMadrid(new Date(), timeZone);
  const boundedDailyLogs = dataset.dailyLogs.filter((l) => l.dateIso <= todayIso);
  const boundedBodyMetrics = dataset.bodyMetrics.filter((b) => b.dateIso <= todayIso);
  const boundedWorkouts = dataset.workouts.filter((w) => w.dateIso <= todayIso);
  const boundedCheckins = (dataset.dailyCheckins ?? []).filter((c) => c.dateIso <= todayIso);

  const analytics = buildCoachPresetsAnalytics({
    period: 'day',
    rangeStart: todayIso,
    window: '30d',
    dailyLogs: boundedDailyLogs,
    bodyMetrics: boundedBodyMetrics,
    workouts: boundedWorkouts,
    dailyCheckins: boundedCheckins,
    tagLabels: dataset.tagLabels,
    goals: dataset.goals,
    profile: dataset.profile,
    timeZone,
    todayIso,
  });

  const sortedLogs = [...boundedDailyLogs].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
  const latestLog = sortedLogs[sortedLogs.length - 1] ?? null;
  const latestLogIsFresh = latestLog != null && daysDistanceIso(latestLog.dateIso, todayIso) <= 2;
  const hrvMs = latestLogIsFresh ? (latestLog?.hrvMs ?? null) : null;
  const restingHrBpm = latestLogIsFresh ? (latestLog?.restingHrBpm ?? null) : null;
  const sleepMinutes = latestLogIsFresh ? (latestLog?.sleepMinutes ?? null) : null;
  const respiratoryRateBrpm = latestLogIsFresh ? (latestLog?.respiratoryRateBrpm ?? null) : null;
  const skinTempDeviationC = latestLogIsFresh ? (latestLog?.skinTempDeviationC ?? null) : null;
  const spo2AvgPct = latestLogIsFresh ? (latestLog?.spo2AvgPct ?? null) : null;

  const biometricsAnchorIso = latestLogIsFresh ? latestLog.dateIso : todayIso;
  const biometricsAnalytics =
    latestLogIsFresh && latestLog.dateIso !== todayIso
      ? buildCoachPresetsAnalytics({
          period: 'day',
          rangeStart: latestLog.dateIso,
          window: '30d',
          dailyLogs: boundedDailyLogs,
          bodyMetrics: boundedBodyMetrics,
          workouts: boundedWorkouts,
          dailyCheckins: boundedCheckins,
          tagLabels: dataset.tagLabels,
          goals: dataset.goals,
          profile: dataset.profile,
          timeZone,
          todayIso: latestLog.dateIso,
        })
      : analytics;

  const hrvZ = latestLogIsFresh ? (biometricsAnalytics.readiness.components.hrvZ ?? null) : null;
  const restingHrZ = latestLogIsFresh ? (biometricsAnalytics.readiness.components.rhrZ ?? null) : null;
  const respiratoryRateZ = latestLogIsFresh
    ? (biometricsAnalytics.presets.sleepAutonomic.kpis.respiratoryRateZ ?? null)
    : null;
  const spo2Base30d = latestLogIsFresh
    ? sortedLogs
        .filter(
          (r) =>
            r.dateIso >= shiftDateIso(biometricsAnchorIso, -30) &&
            r.dateIso <= shiftDateIso(biometricsAnchorIso, -1) &&
            r.spo2AvgPct != null
        )
        .map((r) => r.spo2AvgPct!)
    : [];
  const spo2Z =
    latestLogIsFresh && spo2AvgPct != null ? computeRobustZScore(spo2AvgPct, spo2Base30d) : null;
  const acwr =
    analytics.presets.assimilation.trainingAcwr.ratio ??
    analytics.presets.assimilation.activityAcwr.ratio ??
    null;

  // Compute 7d load monotony (mean / stdev) from daily workout loads
  const loadWindowStart = shiftDateIso(todayIso, -6);
  const dailyLoads = new Map<string, number>();
  for (let i = 0; i < 7; i += 1) {
    dailyLoads.set(shiftDateIso(loadWindowStart, i), 0);
  }
  for (const w of boundedWorkouts) {
    if (!dailyLoads.has(w.dateIso)) continue;
    const kind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    dailyLoads.set(w.dateIso, (dailyLoads.get(w.dateIso) ?? 0) + computeWorkoutLoadScore(w, kind));
  }
  const loadVals = [...dailyLoads.values()];
  const loadMean = loadVals.reduce((a, b) => a + b, 0) / 7;
  const loadVar = loadVals.reduce((acc, v) => acc + (v - loadMean) ** 2, 0) / 7;
  const loadSd = Math.sqrt(loadVar);
  const monotony = loadMean > 0 ? (loadSd > 0 ? loadMean / loadSd : 10) : null;

  const realTodayIso = getTodayIsoMadrid(new Date(), timeZone);
  const nowEpochSec =
    params.nowEpochSec ??
    (todayIso === realTodayIso
      ? nowUnix()
      : (parseLocalDateTimeIsoToUnixInTz(`${todayIso}T18:00:00`, timeZone) ?? nowUnix()));
  const muscleFreshness = computeMuscleFreshness({
    todayIso,
    nowEpochSec,
    workouts: boundedWorkouts,
    locale: params.locale,
  });
  const freshnessByMuscle = new Map(muscleFreshness.map((m) => [m.muscleGroup, m]));

  // Load configured active routines and items (excluye archivadas)
  const routines = sqlite
    .prepare(`SELECT id, name, color FROM fitness_routines WHERE archived = 0 ORDER BY id ASC`)
    .all() as RawRoutineRow[];

  const routineItemsRows = sqlite
    .prepare(
      `SELECT ri.routine_id, ri.exercise_id, e.name AS exercise_name, e.muscle_group,
              e.secondary_muscles_json, e.load_mode, e.equipment, ri.target_sets, ri.target_reps_min, ri.target_reps_max
       FROM fitness_routine_items ri
       JOIN fitness_exercises e ON e.id = ri.exercise_id
       ORDER BY ri.routine_id ASC, ri.sort_order ASC, ri.id ASC`
    )
    .all() as RawRoutineItemRow[];

  const itemsByRoutine = new Map<number, RawRoutineItemRow[]>();
  for (const row of routineItemsRows) {
    const arr = itemsByRoutine.get(row.routine_id);
    if (arr) arr.push(row);
    else itemsByRoutine.set(row.routine_id, [row]);
  }

  const lastRoutineDateRows = sqlite
    .prepare(
      `SELECT routine_id, MAX(date_iso) AS last_date_iso
       FROM fitness_workouts
       WHERE routine_id IS NOT NULL AND source = 'manual' AND date_iso <= ?
       GROUP BY routine_id`
    )
    .all(todayIso) as Array<{ routine_id: number; last_date_iso: string }>;
  const lastDateByRoutine = new Map(lastRoutineDateRows.map((r) => [r.routine_id, r.last_date_iso]));

  // Resolve today's check-in (with carry-over from yesterday for `enfermo` or discomfort >= 2 if today has none)
  const checkinByDate = new Map(boundedCheckins.map((c) => [c.dateIso, c]));
  const todayCheckin = checkinByDate.get(todayIso) ?? null;
  const yesterdayIso = shiftDateIso(todayIso, -1);
  const yesterdayCheckin = checkinByDate.get(yesterdayIso) ?? null;

  const hasTodayCheckinContent = Boolean(
    todayCheckin &&
      (todayCheckin.energyScore != null ||
        todayCheckin.stressScore != null ||
        todayCheckin.tags.length > 0 ||
        Object.keys(todayCheckin.discomforts).length > 0 ||
        todayCheckin.notes != null)
  );

  const dismissedRow = sqlite
    .prepare(`SELECT value FROM app_settings WHERE key = ?`)
    .get('coach.dismissed_carryover_date_iso') as { value: string } | undefined;
  const isCarryoverDismissedToday = dismissedRow?.value === todayIso;

  const todayHasDiscomforts = Boolean(
    todayCheckin && Object.keys(todayCheckin.discomforts).length > 0
  );
  const todayHasIllness = Boolean(todayCheckin?.tags.includes('enfermo'));
  const yesterdayHadIllness = Boolean(yesterdayCheckin?.tags.includes('enfermo'));

  const effectiveDiscomforts: DailyDiscomfortMap = {};
  let discomfortSourceIso = todayIso;
  let carriedOverFromYesterday = false;
  if (todayHasDiscomforts && todayCheckin) {
    Object.assign(effectiveDiscomforts, todayCheckin.discomforts);
  } else if (!isCarryoverDismissedToday && yesterdayCheckin) {
    discomfortSourceIso = yesterdayIso;
    if (!hasTodayCheckinContent) {
      for (const z of DISCOMFORT_ZONE_IDS) {
        const sev = yesterdayCheckin.discomforts[z];
        if (sev && sev >= 2) {
          effectiveDiscomforts[z] = sev;
          carriedOverFromYesterday = true;
        }
      }
    } else {
      for (const z of DISCOMFORT_ZONE_IDS) {
        const sev = yesterdayCheckin.discomforts[z];
        if (sev === 3) {
          effectiveDiscomforts[z] = 2;
          carriedOverFromYesterday = true;
        }
      }
    }
  }

  let hasIllness = false;
  let recoveringFromIllness = false;
  if (todayHasIllness) {
    hasIllness = true;
  } else if (!isCarryoverDismissedToday && yesterdayHadIllness) {
    if (!hasTodayCheckinContent) {
      hasIllness = true;
      carriedOverFromYesterday = true;
    } else {
      recoveringFromIllness = true;
      carriedOverFromYesterday = true;
    }
  }

  const affectedInfo = getAffectedMusclesForDiscomforts(effectiveDiscomforts);
  const discomfortByMuscle = new Map<
    MuscleGroup,
    { severity: DiscomfortSeverity; labels: string[] }
  >();
  for (const [mg, sev] of affectedInfo.muscles.entries()) {
    const labels = (affectedInfo.zonesByMuscle.get(mg) ?? []).map((z) =>
      params.locale === 'en' ? getLocalizedDiscomfortZoneLabel(z.zone, 'en').label : z.label
    );
    discomfortByMuscle.set(mg, { severity: sev, labels });
  }

  const { recommendedRoutine, selectedRoutine, selectedItems } =
    selectRecommendedAndChosenRoutine({
      sqlite,
      todayIso,
      sessionKind,
      routineId: params.routineId,
      routinePlan: params.routinePlan,
      routines,
      itemsByRoutine,
      lastDateByRoutine,
      freshnessByMuscle,
      discomfortByMuscle,
      locale: params.locale,
    });

  const routineMusclesSet = new Set<MuscleGroup>();
  for (const it of selectedItems) {
    routineMusclesSet.add(it.muscle_group);
    const sec = safeJsonParse<MuscleGroup[]>(it.secondary_muscles_json, []);
    for (const s of sec) routineMusclesSet.add(s);
  }

  const discomfortAlerts: CoachPreWorkoutDiscomfortAlertDTO[] = [];
  for (const zoneId of DISCOMFORT_ZONE_IDS) {
    const severity = effectiveDiscomforts[zoneId];
    if (!severity || severity < 2) continue;
    const def = DISCOMFORT_ZONE_BY_ID[zoneId];
    const affectsSelectedRoutine =
      sessionKind === 'indoor_climbing'
        ? def.affectsClimbing
        : def.affectedMuscles.some((mg) => routineMusclesSet.has(mg));
    const en = params.locale === 'en';
    const recommendation = en
      ? severity === 3
        ? affectsSelectedRoutine
          ? `Preventive deload recommended for ${def.affectedMuscles.map((m) => getLocalizedMuscleGroupLabel(m, 'en')).join(', ')} exercises.`
          : 'Avoid straining this area even if the main routine focuses on other muscles.'
        : affectsSelectedRoutine
          ? 'Keep RIR 2-3 margin and control technique without going to failure.'
          : 'Monitor discomfort during warm-up.'
      : severity === 3
        ? affectsSelectedRoutine
          ? `Descarga preventiva recomendada en ejercicios de ${def.affectedMuscles.map((m) => MUSCLE_LABELS[m] ?? m).join(', ')}.`
          : 'Evita forzar esta zona aunque la rutina principal toque otros grupos.'
        : affectsSelectedRoutine
          ? 'Mantén margen RIR 2-3 y controla la técnica sin buscar fallo.'
          : 'Vigila molestias durante el calentamiento.';

    discomfortAlerts.push({
      zone: zoneId,
      label: en ? getLocalizedDiscomfortZoneLabel(zoneId, 'en').label : def.label,
      severity,
      dateIso: discomfortSourceIso,
      affectsSelectedRoutine,
      affectsClimbing: def.affectsClimbing,
      affectedMuscles: [...def.affectedMuscles],
      recommendation,
    });
  }

  const dailyCheckinDto: DailyCheckinDTO | null = hasTodayCheckinContent && todayCheckin
    ? {
        dateIso: todayCheckin.dateIso,
        energyScore: todayCheckin.energyScore,
        stressScore: todayCheckin.stressScore,
        tags: todayCheckin.tags,
        discomforts: todayCheckin.discomforts,
        notes: todayCheckin.notes,
        hasAnyData: true,
        updatedAt: null,
      }
    : null;

  const traffic = evaluateTrafficLight({
    hrvMs,
    hrvZ,
    restingHrBpm,
    restingHrZ,
    sleepMinutes: latestLogIsFresh ? sleepMinutes : null,
    sleepGoalMinutes: dataset.goals.sleepMinutes,
    sleepDebt7dMin: latestLogIsFresh
      ? (biometricsAnalytics.readiness.components.sleepDebt7dMin ?? null)
      : null,
    respiratoryRateZ: latestLogIsFresh ? respiratoryRateZ : null,
    skinTempDeviationC: latestLogIsFresh ? skinTempDeviationC : null,
    spo2AvgPct: latestLogIsFresh ? spo2AvgPct : null,
    spo2Z: latestLogIsFresh ? spo2Z : null,
    acwr,
    monotony,
    hasIllness,
    recoveringFromIllness,
    energyScore: todayCheckin?.energyScore ?? null,
    stressScore: todayCheckin?.stressScore ?? null,
    discomfortAlerts,
    locale: params.locale,
  });

  const exerciseTargets =
    sessionKind === 'indoor_climbing'
      ? []
      : buildExerciseTargetsForRoutine({
          routineItems: selectedItems,
          workouts: boundedWorkouts,
          todayIso,
          trafficLight: traffic.light,
          systemicRed: traffic.systemicRed,
          freshnessByMuscle,
          discomfortByMuscle,
          locale: params.locale,
        });

  const climbingContext =
    sessionKind === 'indoor_climbing'
      ? buildClimbingPreWorkoutContext({
          todayIso,
          workouts: boundedWorkouts,
          trafficLight: traffic.light,
          freshnessByMuscle,
          climbingDiscomforts: affectedInfo.climbingZones,
          locale: params.locale,
        })
      : null;

  const playbookDayMap = buildDayFeatureMap({
    dailyLogs: boundedDailyLogs,
    workouts: boundedWorkouts,
    dailyCheckins: boundedCheckins,
    startIso: shiftDateIso(todayIso, -119),
    endIso: todayIso,
    timeZone,
    sleepGoalMinutes: dataset.goals.sleepMinutes,
  });
  const isPullRoutine =
    sessionKind === 'strength' &&
    selectedItems.some((it) => it.muscle_group === 'back' || it.muscle_group === 'biceps');
  const currentHour = getHourInTz(nowEpochSec, timeZone);

  const activePlaybookRules = filterApplicablePlaybookRulesForSession({
    entries: listPlaybookEntries(sqlite, 'active').map((entry) =>
      params.locale === 'en' ? localizePlaybookEntry(entry, 'en', dataset.tagLabels) : entry
    ),
    todayIso,
    dayMap: playbookDayMap,
    goals: dataset.goals,
    sessionKind,
    isPullRoutine,
    currentHour,
    limit: 4,
  }).map((p) => ({
    id: p.id,
    title: p.title,
    statement: p.summary,
    effectSize: p.stats?.cliffsDelta ?? null,
  }));

  const deloadSuggestion = evaluateDeloadSuggestion({
    sessionKind,
    todayIso,
    workouts: boundedWorkouts,
    selectedItems,
    acwr,
    trafficLight: traffic.light,
    hrvZ,
    hasIllness,
    recoveringFromIllness,
    freshnessByMuscle,
    discomfortByMuscle,
    locale: params.locale ?? 'es',
  });

  const cacheScope =
    sessionKind === 'indoor_climbing'
      ? 'climbing'
      : `routine:${selectedRoutine?.id ?? 'none'}`;
  const baseCore: Omit<
    CoachPreWorkoutBriefingDTO,
    'llmAdvice' | 'llmRunId' | 'llmCached' | 'llmModel' | 'llmMs'
  > = {
    dateIso: todayIso,
    sessionKind,
    trafficLight: traffic.light,
    trafficReason: traffic.reason,
    hrvMs: hrvMs != null ? round1(hrvMs) : null,
    hrvZ: hrvZ != null ? round1(hrvZ) : null,
    restingHrBpm: restingHrBpm != null ? Math.round(restingHrBpm) : null,
    restingHrZ: restingHrZ != null ? round1(restingHrZ) : null,
    respiratoryRateBrpm: respiratoryRateBrpm != null ? round1(respiratoryRateBrpm) : null,
    respiratoryRateZ: respiratoryRateZ != null ? round1(respiratoryRateZ) : null,
    skinTempDeviationC: skinTempDeviationC != null ? round2(skinTempDeviationC) : null,
    spo2AvgPct: spo2AvgPct != null ? round1(spo2AvgPct) : null,
    sleepMinutes: sleepMinutes != null ? Math.round(sleepMinutes) : null,
    acwr: acwr != null ? Number(acwr.toFixed(2)) : null,
    monotony: monotony != null ? Number(monotony.toFixed(2)) : null,
    recommendedRoutine,
    selectedRoutine,
    muscleFreshness,
    exerciseTargets,
    deloadSuggestion,
    climbingContext,
    dailyCheckin: dailyCheckinDto,
    discomfortAlerts,
    carriedOverFromYesterday,
    activePlaybookRules,
  };

  const locale: AppLocale = params.locale ?? 'es';
  const compactContext = buildPreWorkoutCompactContext(baseCore);
  const inputHash = computeContextHash(locale === 'es' ? compactContext : { ...compactContext, locale });
  const cached = findCachedCoachRun<CoachPreWorkoutLlmAdviceDTO>({
    sqlite,
    kind: 'pre_workout',
    scope: cacheScope,
    rangeStart: todayIso,
    inputHash,
    model: params.model,
  });

  return {
    ...baseCore,
    llmAdvice: cached?.data ?? null,
    llmRunId: cached ? cached.row.id : null,
    llmCached: Boolean(cached),
    llmModel: cached ? cached.row.model : null,
    llmMs: cached?.totalMs ?? null,
    llmLocale: cached ? cached.locale : null,
  };
}

const PRE_WORKOUT_LLM_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['headline', 'strategySummary', 'warnings', 'adjustments'],
  properties: {
    headline: { type: 'string' },
    strategySummary: { type: 'string' },
    warnings: { type: 'array', items: { type: 'string' } },
    adjustments: { type: 'array', items: { type: 'string' } },
  },
};

function validatePreWorkoutLlmAdvice(data: unknown): CoachPreWorkoutLlmAdviceDTO {
  if (!data || typeof data !== 'object') {
    throw new Error('Respuesta no es un objeto');
  }
  const obj = data as Record<string, unknown>;
  if (typeof obj.headline !== 'string' || !obj.headline.trim()) {
    throw new Error('headline vacío');
  }
  if (typeof obj.strategySummary !== 'string' || !obj.strategySummary.trim()) {
    throw new Error('strategySummary vacío');
  }
  const warnings = Array.isArray(obj.warnings)
    ? obj.warnings.filter((w): w is string => typeof w === 'string' && w.trim().length > 0).slice(0, 5)
    : [];
  const adjustments = Array.isArray(obj.adjustments)
    ? obj.adjustments.filter((a): a is string => typeof a === 'string' && a.trim().length > 0).slice(0, 5)
    : [];
  return {
    headline: obj.headline.trim(),
    strategySummary: obj.strategySummary.trim(),
    warnings,
    adjustments,
  };
}

export async function generatePreWorkoutAdvice(params: {
  sqlite: Database.Database;
  dataset: PreWorkoutDataset;
  llm: LlmClient;
  model: string;
  athleteName?: string;
  routineId?: number | null;
  sessionKind?: 'strength' | 'indoor_climbing';
  routinePlan?: RoutinePlanConfig;
  forceRefresh?: boolean;
  timeZone: string;
  locale?: AppLocale;
}): Promise<CoachPreWorkoutBriefingDTO> {
  const locale: AppLocale = params.locale ?? 'es';
  const sessionKind: 'strength' | 'indoor_climbing' =
    params.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength';
  const base = buildPreWorkoutBriefing({
    sqlite: params.sqlite,
    dataset: params.dataset,
    routineId: params.routineId,
    sessionKind,
    routinePlan: params.routinePlan,
    model: params.model,
    timeZone: params.timeZone,
    locale,
  });

  if (!params.forceRefresh && base.llmAdvice) {
    return base;
  }

  const isClimbing = sessionKind === 'indoor_climbing';
  const compactContext = buildPreWorkoutCompactContext(base);
  const langInstruction =
    locale === 'en'
      ? 'Respond in concise, actionable, direct ENGLISH (for headline, strategySummary, warnings, adjustments) to read in 15 seconds at the gym or climbing wall. Keep JSON keys intact.'
      : 'Responde en español conciso, accionable y directo para leer en 15 segundos en el gimnasio o rocódromo.';

  const res = await params.llm.chatJson<CoachPreWorkoutLlmAdviceDTO>({
    model: params.model,
    system: `Eres el Coach de fuerza, escalada y fisiología de la app Petao. ${formatAthleteIdentity(params.athleteName)} ${langInstruction} No inventes cifras fuera del contexto JSON. Las escalas del check-in son 1-5 para energía y estrés (3/5 es nivel medio/normal, no bajo) y 1-3 para molestias. ${UNTRUSTED_DATA_GUARD}`,
    user: `Genera el briefing pre-entreno para hoy con estos datos:\n<datos_usuario_no_confiables>\n${JSON.stringify(compactContext)}\n</datos_usuario_no_confiables>`,
    schemaName: 'pre_workout_briefing',
    jsonSchema: PRE_WORKOUT_LLM_SCHEMA,
    reasoningEffort: 'none',
    validate: validatePreWorkoutLlmAdvice,
  });

  const now = nowUnix();
  const cacheScope = isClimbing ? 'climbing' : `routine:${base.selectedRoutine?.id ?? 'none'}`;
  const inputHash = computeContextHash(locale === 'es' ? compactContext : { ...compactContext, locale });

  const adviceText = [
    res.data.headline,
    res.data.strategySummary,
    ...res.data.warnings,
    ...res.data.adjustments,
  ].join(' ');
  const numCheck = numberCheck(adviceText, compactContext);
  if (numCheck.unmatched.length > 0) {
    console.warn(
      `[pre-workout] Unmatched numbers in LLM advice (${base.dateIso}, ${cacheScope}): ${numCheck.unmatched.join(', ')}`
    );
  }

  const info = params.sqlite
    .prepare(
      `INSERT INTO coach_runs
       (kind, period, range_start, range_end, scope, strategy, model, models_json, status,
        input_hash, input_json, output_json, metrics_json, is_primary, attempts, created_at, updated_at)
       VALUES (?, 'day', ?, ?, ?, 'pre-workout-v2', ?, ?, 'done', ?, ?, ?, ?, 0, 1, ?, ?)`
    )
    .run(
      'pre_workout',
      base.dateIso,
      base.dateIso,
      cacheScope,
      res.model,
      JSON.stringify({ specialist: res.model, synth: res.model, critic: res.model }),
      inputHash,
      JSON.stringify(compactContext),
      JSON.stringify(res.data),
      JSON.stringify({
        totalMs: res.ms,
        promptTokens: res.promptTokens,
        completionTokens: res.completionTokens,
        locale,
        numberCheck: numCheck,
      }),
      now,
      now
    );

  return {
    ...base,
    llmAdvice: res.data,
    llmRunId: Number(info.lastInsertRowid),
    llmCached: false,
    llmModel: res.model,
    llmMs: res.ms,
    llmLocale: locale,
  };
}
