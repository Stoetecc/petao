import { computeWeightEmaSeries } from '../../../../shared/body-metrics.js';
import { getLocalizedMuscleGroupLabel } from '../../../../shared/domain-i18n.js';
import type { AppLocale } from '../../../../shared/i18n.js';
import { MUSCLE_GROUP_LABELS } from '../../../../shared/muscle-taxonomy.js';
import type {
  CoachBodyPerimetersSummaryDTO,
  CoachMuscleVolumeCurveDTO,
  CoachRelativeStrengthItemDTO,
  CoachSessionQualityDTO,
  MuscleGroup,
} from '../../../../shared/types.js';
import { daysDistanceIso, shiftDateIso } from '../../../utils/time.js';
import { classifyWorkoutActivity, computeEstimated1Rm, getEquipmentLoadMultiplier } from '../../fitness.js';
import {
  computeIntraSetFatigue,
  computeWorkoutLoadScore,
} from '../correlations.js';
import {
  getMondayOfWeekIso,
  mean,
  round1,
  round2,
  type BodyMetricRow,
  type WorkoutLogRow,
} from '../health-features.js';
import { mannWhitneyUTest } from '../stats-rigor.js';

const MUSCLE_LABELS_V2: Record<MuscleGroup, string> = MUSCLE_GROUP_LABELS;

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0
    ? (sorted[mid - 1]! + sorted[mid]!) / 2
    : sorted[mid]!;
}

function computeCliffsDelta(valsA: number[], valsB: number[]): number | null {
  if (valsA.length === 0 || valsB.length === 0) return null;
  let greater = 0;
  let less = 0;
  for (const a of valsA) {
    for (const b of valsB) {
      if (a > b) greater += 1;
      else if (a < b) less += 1;
    }
  }
  return round2((greater - less) / (valsA.length * valsB.length));
}

export function computeMuscleVolumeCurves(params: {
  workouts: WorkoutLogRow[];
  rangeEnd: string;
  weeksWindow?: number;
  maxDataDateIso?: string;
  locale?: AppLocale;
}): CoachMuscleVolumeCurveDTO[] {
  const en = params.locale === 'en';
  const weeksWindow = params.weeksWindow ?? 20;
  const currentMonday = getMondayOfWeekIso(params.rangeEnd);
  const firstMonday = shiftDateIso(currentMonday, -(weeksWindow - 1) * 7);
  const futureCapIso = shiftDateIso(params.rangeEnd, 28);
  const upperBoundIso = params.maxDataDateIso ?? params.rangeEnd;
  const effectiveMaxIso = upperBoundIso < futureCapIso ? upperBoundIso : futureCapIso;

  const loadWorkouts = params.workouts
    .filter((w) => {
      const kind =
        w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
      return (
        w.dateIso >= firstMonday &&
        w.dateIso <= effectiveMaxIso &&
        (kind === 'strength' || kind === 'indoor_climbing' || w.sets.some((s) => s.isCompleted))
      );
    })
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  interface ExSnapshot {
    dateIso: string;
    exerciseKey: string;
    muscleGroup: MuscleGroup;
    e1Rm: number;
  }

  const exSnapshots: ExSnapshot[] = [];
  const weekMuscleData = new Map<
    string,
    Map<MuscleGroup, { direct: number; indirect: number; exerciseCounts: Map<string, number> }>
  >();

  for (const w of loadWorkouts) {
    const kind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    const wMonday = getMondayOfWeekIso(w.dateIso);
    const inMainWindow = w.dateIso >= firstMonday && w.dateIso <= params.rangeEnd;

    let weekMap = weekMuscleData.get(wMonday);
    if (inMainWindow && !weekMap) {
      weekMap = new Map();
      weekMuscleData.set(wMonday, weekMap);
    }

    if (kind === 'indoor_climbing') {
      const completedRoutes = (w.climbingRoutes ?? []).filter((r) => r.isCompleted).length;
      if ((completedRoutes > 0 || w.durationMinutes >= 20) && inMainWindow && weekMap) {
        const climbEquivSets =
          completedRoutes > 0
            ? Math.max(2, Math.min(10, Math.round(completedRoutes * 0.6)))
            : Math.max(2, Math.min(8, Math.round(w.durationMinutes / 12)));
        for (const mg of ['forearms', 'back', 'biceps', 'core'] as MuscleGroup[]) {
          const cur = weekMap.get(mg) ?? {
            direct: 0,
            indirect: 0,
            exerciseCounts: new Map<string, number>(),
          };
          cur.indirect += climbEquivSets * 0.5;
          weekMap.set(mg, cur);
        }
      }
    }

    const completed = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    if (completed.length === 0) continue;

    const exBest = new Map<string, { muscleGroup: MuscleGroup; bestE1Rm: number }>();

    for (const s of completed) {
      const exKey = `${s.exerciseId}:${s.equipment ?? 'none'}`;
      if (s.loadMode === 'weight' && s.weightKg > 0 && s.reps > 0) {
        const effRir = s.rir != null && Number.isFinite(s.rir) && s.rir >= 0 ? Math.min(8, s.rir) : 0;
        const e1rm = computeEstimated1Rm(s.weightKg, s.reps + effRir);
        const prev = exBest.get(exKey);
        if (!prev || e1rm > prev.bestE1Rm) {
          exBest.set(exKey, { muscleGroup: s.muscleGroup, bestE1Rm: e1rm });
        }
      }

      if (inMainWindow && weekMap) {
        const curPrimary = weekMap.get(s.muscleGroup) ?? {
          direct: 0,
          indirect: 0,
          exerciseCounts: new Map<string, number>(),
        };
        curPrimary.direct += 1;
        curPrimary.exerciseCounts.set(exKey, (curPrimary.exerciseCounts.get(exKey) ?? 0) + 1);
        weekMap.set(s.muscleGroup, curPrimary);

        for (const sec of s.secondaryMuscles ?? []) {
          if (sec === s.muscleGroup) continue;
          const curSec = weekMap.get(sec) ?? {
            direct: 0,
            indirect: 0,
            exerciseCounts: new Map<string, number>(),
          };
          curSec.indirect += 0.5;
          weekMap.set(sec, curSec);
        }
      }
    }

    for (const [exKey, info] of exBest.entries()) {
      exSnapshots.push({
        dateIso: w.dateIso,
        exerciseKey: exKey,
        muscleGroup: info.muscleGroup,
        e1Rm: info.bestE1Rm,
      });
    }
  }

  const allMuscles = new Set<MuscleGroup>();
  for (const mMap of weekMuscleData.values()) {
    for (const mg of mMap.keys()) allMuscles.add(mg);
  }

  const curves: CoachMuscleVolumeCurveDTO[] = [];

  for (const mg of allMuscles) {
    const entries: Array<{
      weekStart: string;
      direct: number;
      indirect: number;
      total: number;
      progPct: number | null;
    }> = [];

    for (const [weekStart, mMap] of weekMuscleData.entries()) {
      const rec = mMap.get(mg);
      if (!rec || rec.direct + rec.indirect <= 0) continue;

      const weekEnd = shiftDateIso(weekStart, 6);
      const nextStart = shiftDateIso(weekEnd, 1);
      const nextEnd = shiftDateIso(weekEnd, 14);
      let weightedSum = 0;
      let totalWeight = 0;

      for (const [exKey, setCount] of rec.exerciseCounts.entries()) {
        const curVals = exSnapshots
          .filter((s) => s.exerciseKey === exKey && s.dateIso >= weekStart && s.dateIso <= weekEnd)
          .map((s) => s.e1Rm);
        const nextVals = exSnapshots
          .filter((s) => s.exerciseKey === exKey && s.dateIso >= nextStart && s.dateIso <= nextEnd)
          .map((s) => s.e1Rm);
        if (curVals.length > 0 && nextVals.length > 0) {
          const curMean = mean(curVals);
          const nextMean = mean(nextVals);
          if (curMean !== null && nextMean !== null && curMean > 0) {
            const deltaPct = ((nextMean - curMean) / curMean) * 100;
            const wSets = Math.max(1, setCount);
            weightedSum += deltaPct * wSets;
            totalWeight += wSets;
          }
        }
      }

      entries.push({
        weekStart,
        direct: round1(rec.direct),
        indirect: round1(rec.indirect),
        total: round1(rec.direct + rec.indirect),
        progPct: totalWeight > 0 ? round2(weightedSum / totalWeight) : null,
      });
    }

    if (entries.length === 0) continue;

    const currentEntry = entries.find((e) => e.weekStart === currentMonday);
    const currentWeeklySets = currentEntry ? currentEntry.total : 0;
    const directAvg = round1(mean(entries.map((e) => e.direct))!);
    const indirectAvg = round1(mean(entries.map((e) => e.indirect))!);
    const totalAvg = round1(mean(entries.map((e) => e.total))!);

    let sweetSpotMinSets: number | null = null;
    let sweetSpotMaxSets: number | null = null;
    let progressionRateLowVol: number | null = null;
    let progressionRateMidVol: number | null = null;
    let progressionRateHighVol: number | null = null;
    let status: CoachMuscleVolumeCurveDTO['status'] = 'sin_datos';

    // Excluir semanas de descarga/vacaciones (< 60% de la media) para evitar causalidad inversa
    const withProgRaw = entries
      .filter((e) => e.progPct !== null && e.total >= 0.6 * totalAvg)
      .sort((a, b) => a.total - b.total);
    if (withProgRaw.length >= 14) {
      const globalMedianProg = median(withProgRaw.map((e) => e.progPct!)) ?? 0;
      const withProg = withProgRaw.map((e) => ({
        ...e,
        centeredProg: e.progPct! - globalMedianProg,
      }));
      const third = Math.max(4, Math.floor(withProg.length / 3));
      const lowBand = withProg.slice(0, third);
      const midBand = withProg.slice(third, Math.max(third + 1, withProg.length - third));
      const highBand = withProg.slice(Math.max(third + 1, withProg.length - third));

      const lowRate = mean(lowBand.map((e) => e.progPct!));
      const midRate = mean(midBand.map((e) => e.progPct!));
      const highRate = mean(highBand.map((e) => e.progPct!));

      progressionRateLowVol = lowRate !== null ? round2(lowRate) : null;
      progressionRateMidVol = midRate !== null ? round2(midRate) : null;
      progressionRateHighVol = highRate !== null ? round2(highRate) : null;

      const bands = [
        { band: lowBand, centeredMed: median(lowBand.map((e) => e.centeredProg)) },
        { band: midBand, centeredMed: median(midBand.map((e) => e.centeredProg)) },
        { band: highBand, centeredMed: median(highBand.map((e) => e.centeredProg)) },
      ].filter(
        (b): b is { band: typeof lowBand; centeredMed: number } =>
          b.band.length >= 4 && b.centeredMed !== null
      );

      if (bands.length >= 2) {
        bands.sort((a, b) => b.centeredMed - a.centeredMed);
        const best = bands[0]!;
        const bestSet = new Set(best.band);
        const rest = withProg.filter((e) => !bestSet.has(e));
        if (rest.length >= 8) {
          const bestCentered = best.band.map((e) => e.centeredProg);
          const restCentered = rest.map((e) => e.centeredProg);
          const mw = mannWhitneyUTest(bestCentered, restCentered);
          const cliffs = computeCliffsDelta(bestCentered, restCentered);
          const bestMedianCentered = median(bestCentered);
          const restMedianCentered = median(restCentered);
          const bestMedianRaw = median(best.band.map((e) => e.progPct!));
          if (
            mw !== null &&
            mw.pValue <= 0.05 &&
            cliffs !== null &&
            cliffs >= 0.45 &&
            bestMedianCentered !== null &&
            restMedianCentered !== null &&
            bestMedianCentered - restMedianCentered >= 0.5 &&
            bestMedianRaw !== null &&
            bestMedianRaw > 0.25
          ) {
            sweetSpotMinSets = round1(Math.min(...best.band.map((e) => e.total)));
            sweetSpotMaxSets = round1(Math.max(...best.band.map((e) => e.total)));
            if (currentWeeklySets > 0) {
              if (currentWeeklySets < sweetSpotMinSets) status = 'infra_estimulo';
              else if (currentWeeklySets > sweetSpotMaxSets) status = 'sobre_volumen';
              else status = 'optimo';
            }
          }
        }
      }
    }

  const label = en ? getLocalizedMuscleGroupLabel(mg, 'en') : (MUSCLE_LABELS_V2[mg] ?? mg);
    let interpretation = en
      ? `${label}: avg ${totalAvg} sets/wk (${directAvg} direct + ${indirectAvg} indirect at 0.5x).`
      : `${label}: media de ${totalAvg} series/sem (${directAvg} directas + ${indirectAvg} indirectas a 0.5x).`;
    if (sweetSpotMinSets !== null && sweetSpotMaxSets !== null) {
      interpretation += en
        ? ` Best progression observed between ${sweetSpotMinSets} and ${sweetSpotMaxSets} sets/wk.`
        : ` Mejor progresión observada entre ${sweetSpotMinSets} y ${sweetSpotMaxSets} series/sem.`;
    }

    curves.push({
      muscleGroup: mg,
      label,
      weeksEvaluated: entries.length,
      directAvgWeeklySets: directAvg,
      indirectAvgWeeklySets: indirectAvg,
      totalAvgWeeklySets: totalAvg,
      currentWeeklySets,
      sweetSpotMinSets,
      sweetSpotMaxSets,
      progressionRateLowVol,
      progressionRateMidVol,
      progressionRateHighVol,
      status,
      interpretation,
    });
  }

  return curves.sort((a, b) => b.totalAvgWeeklySets - a.totalAvgWeeklySets);
}

function findLatestMetric(
  rows: BodyMetricRow[],
  getter: (b: BodyMetricRow) => number | null | undefined
): { value: number; dateIso: string } | null {
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const v = getter(rows[i]!);
    if (v != null && Number.isFinite(v)) {
      return { value: round1(v), dateIso: rows[i]!.dateIso };
    }
  }
  return null;
}

function findMetricDelta30d(
  rows: BodyMetricRow[],
  latest: { value: number; dateIso: string } | null,
  getter: (b: BodyMetricRow) => number | null | undefined
): number | null {
  if (!latest) return null;
  const minIso = shiftDateIso(latest.dateIso, -45);
  const maxIso = shiftDateIso(latest.dateIso, -20);
  const targetIso = shiftDateIso(latest.dateIso, -30);

  const candidates = rows
    .filter((b) => {
      const v = getter(b);
      return v != null && Number.isFinite(v) && b.dateIso >= minIso && b.dateIso <= maxIso;
    })
    .map((b) => ({
      val: getter(b)!,
      dist: daysDistanceIso(b.dateIso, targetIso),
    }))
    .sort((a, b) => a.dist - b.dist);

  if (candidates.length === 0) return null;
  return round1(latest.value - candidates[0]!.val);
}

export function computeBodyPerimetersAndEnergy(params: {
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  dailyLogs?: Array<{ dateIso: string; totalCaloriesKcal?: number | null }>;
  todayIso?: string;
  rangeEnd: string;
  emaWeightKg: number | null;
  weeklyRateKg: number | null;
  avgTotalCaloriesKcal: number | null;
}): CoachBodyPerimetersSummaryDTO {
  const sortedBody = [...params.bodyMetrics]
    .filter((b) => b.dateIso <= params.rangeEnd)
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const latestWaist = findLatestMetric(sortedBody, (b) => b.waistCm);
  const latestChest = findLatestMetric(sortedBody, (b) => b.chestCm);
  const latestHip = findLatestMetric(sortedBody, (b) => b.hipCm);
  const latestArm = findLatestMetric(sortedBody, (b) => b.armCm);
  const latestThigh = findLatestMetric(sortedBody, (b) => b.thighCm);
  const latestMuscle = findLatestMetric(sortedBody, (b) => b.muscleMassKg);

  const dates = [
    latestWaist?.dateIso,
    latestChest?.dateIso,
    latestHip?.dateIso,
    latestArm?.dateIso,
    latestThigh?.dateIso,
    latestMuscle?.dateIso,
  ].filter((d): d is string => Boolean(d));
  const latestDateIso = dates.length > 0 ? dates.sort().at(-1)! : null;

  const implicitEnergyBalanceKcal =
    params.weeklyRateKg !== null ? Math.round((params.weeklyRateKg * 7700) / 7) : null;

  // Cerrar fuga de #286: cuando recibimos dailyLogs, calcular gasto del reloj solo sobre
  // días cerrados (< todayIso) en ventana de 28 días exigiendo >=7 días con totalCaloriesKcal > 0
  // y aplicando horquilla ±15% / ±20% si >=50% de sesiones no-walking son fuerza/escalada.
  let closedAvgTotalKcal: number | null = params.avgTotalCaloriesKcal;
  let watchUncertaintyPct: 15 | 20 = 15;
  if (params.dailyLogs) {
    const endClosed =
      params.todayIso && params.rangeEnd >= params.todayIso
        ? shiftDateIso(params.todayIso, -1)
        : params.rangeEnd;
    const startClosed = shiftDateIso(endClosed, -27);
    const closedTotalKcalVals = params.dailyLogs
      .filter(
        (d) =>
          d.dateIso >= startClosed &&
          d.dateIso <= endClosed &&
          d.totalCaloriesKcal != null &&
          d.totalCaloriesKcal > 0
      )
      .map((d) => d.totalCaloriesKcal!);
    closedAvgTotalKcal =
      closedTotalKcalVals.length >= 7 && mean(closedTotalKcalVals) !== null
        ? Math.round(mean(closedTotalKcalVals)!)
        : null;

    let nonWalk28 = 0;
    let strengthClimb28 = 0;
    for (const w of params.workouts) {
      if (w.dateIso < startClosed || w.dateIso > endClosed) continue;
      const kind = classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name ?? '');
      if (kind === 'walking') continue;
      nonWalk28 += 1;
      if (
        w.sets.length > 0 ||
        (w.climbingRoutes?.length ?? 0) > 0 ||
        kind === 'strength' ||
        kind === 'indoor_climbing'
      ) {
        strengthClimb28 += 1;
      }
    }
    watchUncertaintyPct = nonWalk28 > 0 && strengthClimb28 / nonWalk28 >= 0.5 ? 20 : 15;
  }

  const implicitIntakeKcal =
    closedAvgTotalKcal !== null && implicitEnergyBalanceKcal !== null
      ? Math.round(closedAvgTotalKcal + implicitEnergyBalanceKcal)
      : null;
  const implicitIntakeRange: [number, number] | null =
    closedAvgTotalKcal !== null && implicitEnergyBalanceKcal !== null
      ? [
          Math.max(
            0,
            Math.round(
              closedAvgTotalKcal * (1 - watchUncertaintyPct / 100) + implicitEnergyBalanceKcal
            )
          ),
          Math.max(
            0,
            Math.round(
              closedAvgTotalKcal * (1 + watchUncertaintyPct / 100) + implicitEnergyBalanceKcal
            )
          ),
        ]
      : null;

  // Relative strength over last 56 days using weight-based exercises (>= 2 sessions)
  const relativeStrengthTop: CoachRelativeStrengthItemDTO[] = [];
  if (params.emaWeightKg != null && params.emaWeightKg > 0) {
    const emaSeries = computeWeightEmaSeries(
      sortedBody
        .filter((b) => b.weightKg != null && Number.isFinite(b.weightKg) && b.weightKg > 0)
        .map((b) => ({ dateIso: b.dateIso, weightKg: b.weightKg! })),
      0.2
    );
    const emaByDate = new Map(emaSeries.map((e) => [e.dateIso, e.emaWeightKg]));
    const lookupBw = (dateIso: string): number => {
      const exact = emaByDate.get(dateIso);
      if (exact != null) return exact;
      const prior = [...emaSeries].reverse().find((e) => e.dateIso <= dateIso);
      return prior?.emaWeightKg ?? emaSeries[0]?.emaWeightKg ?? params.emaWeightKg!;
    };

    const start56 = shiftDateIso(params.rangeEnd, -55);
    const byEx = new Map<
      string,
      {
        name: string;
        sets: number;
        firstDateIso: string;
        latestDateIso: string;
        firstE1Rm: number;
        latestE1Rm: number;
        sessions: number;
      }
    >();
    const recentWorkouts = params.workouts
      .filter((w) => w.dateIso >= start56 && w.dateIso <= params.rangeEnd)
      .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

    for (const w of recentWorkouts) {
      const sessionBest = new Map<string, { name: string; e1Rm: number; sets: number }>();
      for (const s of w.sets) {
        if (!s.isCompleted || s.setType === 'warmup' || s.loadMode !== 'weight') continue;
        if (s.weightKg <= 0 || s.reps <= 0) continue;
        const e1Rm = computeEstimated1Rm(
          s.weightKg * getEquipmentLoadMultiplier(s.equipment, s.exerciseName),
          s.reps
        );
        const key = `${s.exerciseId}:${s.equipment ?? 'none'}`;
        const prev = sessionBest.get(key);
        if (!prev) {
          sessionBest.set(key, { name: s.exerciseName, e1Rm, sets: 1 });
        } else {
          prev.sets += 1;
          if (e1Rm > prev.e1Rm) prev.e1Rm = e1Rm;
        }
      }
      for (const [key, info] of sessionBest.entries()) {
        const cur = byEx.get(key);
        if (!cur) {
          byEx.set(key, {
            name: info.name,
            sets: info.sets,
            firstDateIso: w.dateIso,
            latestDateIso: w.dateIso,
            firstE1Rm: info.e1Rm,
            latestE1Rm: info.e1Rm,
            sessions: 1,
          });
        } else {
          cur.sets += info.sets;
          cur.latestDateIso = w.dateIso;
          cur.latestE1Rm = info.e1Rm;
          cur.sessions += 1;
        }
      }
    }

    const top = [...byEx.values()]
      .filter((e) => e.sessions >= 2)
      .sort((a, b) => b.sets - a.sets || b.latestE1Rm - a.latestE1Rm)
      .slice(0, 5);

    for (const ex of top) {
      const firstBw = lookupBw(ex.firstDateIso);
      const latestBw = lookupBw(ex.latestDateIso);
      const rawRatio = latestBw > 0 ? ex.latestE1Rm / latestBw : 0;
      const ratio = round2(rawRatio);
      const startRatio = firstBw > 0 ? ex.firstE1Rm / firstBw : 0;
      const deltaRatioPct =
        startRatio > 0 ? round1(((rawRatio - startRatio) / startRatio) * 100) : null;
      relativeStrengthTop.push({
        exerciseName: ex.name,
        e1RmKg: round1(ex.latestE1Rm),
        weightKg: round1(latestBw),
        ratio,
        deltaRatioPct,
      });
    }
  }

  return {
    latestDateIso,
    waistCm: latestWaist?.value ?? null,
    waistDelta30dCm: findMetricDelta30d(sortedBody, latestWaist, (b) => b.waistCm),
    chestCm: latestChest?.value ?? null,
    hipCm: latestHip?.value ?? null,
    armCm: latestArm?.value ?? null,
    thighCm: latestThigh?.value ?? null,
    muscleMassKg: latestMuscle?.value ?? null,
    muscleMassDelta30dKg: findMetricDelta30d(sortedBody, latestMuscle, (b) => b.muscleMassKg),
    implicitEnergyBalanceKcal,
    implicitIntakeKcal,
    watchUncertaintyPct,
    implicitIntakeRange,
    relativeStrengthTop,
  };
}

export function computeSessionQualitySummary(params: {
  workouts: WorkoutLogRow[];
  rangeStart: string;
  rangeEnd: string;
}): CoachSessionQualityDTO {
  const start60 = shiftDateIso(params.rangeEnd, -59);
  const load60 = params.workouts
    .filter((w) => {
      if (w.dateIso < start60 || w.dateIso > params.rangeEnd) return false;
      const kind =
        w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
      return kind === 'strength' || kind === 'indoor_climbing' || w.sets.some((s) => s.isCompleted);
    })
    .sort((a, b) => a.dateIso.localeCompare(b.dateIso));

  const repDrops: number[] = [];
  const rirDrops: number[] = [];
  const cardiacEffs: Array<{ dateIso: string; eff: number }> = [];

  for (const w of load60) {
    const eff = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
    const fatigue = computeIntraSetFatigue(eff);
    if (fatigue.repDropPct !== null) repDrops.push(fatigue.repDropPct);
    if (fatigue.rirDrop !== null) rirDrops.push(fatigue.rirDrop);

    const kind =
      w.activityKind ?? classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
    const load = computeWorkoutLoadScore(w, kind);
    if (load > 0 && w.avgHrBpm != null && w.avgHrBpm > 0) {
      cardiacEffs.push({ dateIso: w.dateIso, eff: round2(load / w.avgHrBpm) });
    }
  }

  let cardiacEfficiencyTrendPct: number | null = null;
  if (cardiacEffs.length >= 4) {
    const mid = Math.floor(cardiacEffs.length / 2);
    const olderMean = mean(cardiacEffs.slice(0, mid).map((c) => c.eff));
    const newerMean = mean(cardiacEffs.slice(mid).map((c) => c.eff));
    if (olderMean !== null && newerMean !== null && olderMean > 0) {
      cardiacEfficiencyTrendPct = round1(((newerMean - olderMean) / olderMean) * 100);
    }
  }

  const sessionsWithNotesCount = params.workouts.filter(
    (w) =>
      w.dateIso >= params.rangeStart &&
      w.dateIso <= params.rangeEnd &&
      Boolean(w.notes && w.notes.trim().length > 0)
  ).length;

  return {
    avgIntraSetRepDropPct: repDrops.length > 0 ? round1(mean(repDrops)!) : null,
    avgIntraSetRirDrop: rirDrops.length > 0 ? round2(mean(rirDrops)!) : null,
    avgCardiacEfficiency:
      cardiacEffs.length > 0 ? round2(mean(cardiacEffs.map((c) => c.eff))!) : null,
    cardiacEfficiencyTrendPct,
    sessionsWithNotesCount,
  };
}
