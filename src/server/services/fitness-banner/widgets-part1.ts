import type Database from 'better-sqlite3';
import type {
  BannerAccent,
  BannerCardDTO,
  BannerIconKey,
  BannerWidgetId,
  FitnessBannerDTO,
  FitnessSummaryDTO,
  RoutineRecommendationMode,
  RoutineSequenceSkipPolicy,
} from '../../../shared/types.js';
import { resolveNextRoutineInSequence, type SequenceWorkoutEntry } from '../../../shared/routine-sequence.js';
import {
  DEFAULT_TIME_ZONE,
  getIsoWeekKey,
  getTodayIsoMadrid,
  shiftDateIso,
} from '../../utils/time.js';
import {
  computeTrainingAcwr,
  computeWorkoutLoadScore,
  type TrainingAcwrEntry,
} from '../analytics/correlations.js';
import {
  computeReadinessFromScores,
  computeRobustZScore,
  daysBetweenInclusive,
  getMondayOfWeekIso,
  mean,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
} from '../analytics/health-features.js';
import {
  formatClimbingRouteLabel,
  formatClimbingRouteShortBadge,
  normalizeClimbingColors,
} from '../../../shared/climbing.js';
import { classifyWorkoutActivity, computeEstimated1Rm, type FitnessService } from '../fitness.js';
import type { SettingsService } from '../settings.js';

import { getLocalizedMuscleGroupLabel } from '../../../shared/domain-i18n.js';
import type { MuscleGroup } from '../../../shared/types.js';
import {
  computeBestWeeklyStreak,
  computeVolumeBetween,
  daysDiff,
  formatVolShort,
  hashSeed,
  MUSCLE_GROUPS_TRACKED,
  MUSCLE_LABELS_ES,
  placeholderCard,
  weekdayMondayFirst,
  type BannerContext,
  type WidgetDefinition,
} from './helpers.js';

export const WIDGET_CATALOG_PART1: WidgetDefinition[] = [
  {
    id: 'week_goal',
    title: 'Entrenos semana',
    description: 'Progreso hacia tu objetivo semanal con los días L‑D marcados.',
    titleEn: 'Weekly workouts',
    descriptionEn: 'Progress toward your weekly goal with Mon–Sun dots.',
    defaultIcon: 'dumbbell',
    defaultAccent: 'emerald',
    emptyHint: 'Registra entrenos para verlo',
    emptyHintEn: 'Log workouts to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const target = ctx.weeklyGoal;
      const current = ctx.summary.workoutsThisWeek;
      const remaining = Math.max(0, target - current);
      const workoutDatesSet = new Set(ctx.workouts90d.map((w) => w.date_iso));
      const weekDots: boolean[] = [];
      for (let i = 0; i < 7; i += 1) {
        weekDots.push(workoutDatesSet.has(shiftDateIso(ctx.weekMonday, i)));
      }
      const subtitle = en
        ? remaining > 0
          ? `${ctx.summary.workoutsThisMonth} this month · ${remaining} left`
          : `${ctx.summary.workoutsThisMonth} this month · goal reached`
        : remaining > 0
          ? `${ctx.summary.workoutsThisMonth} este mes · falta${remaining === 1 ? '' : 'n'} ${remaining}`
          : `${ctx.summary.workoutsThisMonth} este mes · objetivo cumplido`;

      let relevance = 10;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      if (ctx.dow >= 5 && remaining > 0) {
        relevance = 70;
        severity = 'warning';
        reason = en ? 'Final stretch' : 'Recta final';
      } else if (remaining === 0) {
        relevance = 35;
        severity = 'positive';
        reason = en ? 'Goal reached' : 'Objetivo cumplido';
      }

      return {
        relevance,
        card: {
          id: 'week_goal',
          title: en ? 'Weekly workouts' : 'Entrenos semana',
          icon: 'dumbbell',
          accent: 'emerald',
          value: current,
          decimals: 0,
          unit: `/ ${target}`,
          subtitle,
          severity,
          reason,
          progress: { current, target },
          weekDots,
        },
      };
    },
  },
  {
    id: 'streak',
    title: 'Racha semanal',
    description: 'Semanas consecutivas entrenando, récord personal y aviso si está en riesgo.',
    titleEn: 'Weekly streak',
    descriptionEn: 'Consecutive training weeks, personal best and risk alert.',
    defaultIcon: 'flame',
    defaultAccent: 'orange',
    emptyHint: 'Sin sesiones registradas todavía',
    emptyHintEn: 'No workouts logged yet',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const streak = ctx.summary.currentStreakWeeks;
      const best = Math.max(streak, computeBestWeeklyStreak(ctx.allWorkoutDates));
      const trainedThisWeek = ctx.workouts90d.some(
        (w) => w.date_iso >= ctx.weekMonday && w.date_iso <= ctx.todayIso
      );
      const inDanger = streak > 0 && !trainedThisWeek;

      let relevance = 15;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      if (inDanger && ctx.dow >= 4) {
        relevance = 90;
        severity = 'alert';
        reason = en ? 'Streak at risk' : 'Racha en peligro';
      } else if (inDanger) {
        relevance = 60;
        severity = 'warning';
        reason = en ? 'Streak at risk' : 'Racha en peligro';
      } else if (streak > 0 && streak >= best) {
        relevance = 40;
        severity = 'positive';
        reason = en ? 'Best streak' : 'Mejor racha';
      }

      const subtitle = en
        ? inDanger
          ? 'Train before Sunday to keep it alive'
          : `Best: ${best} wk · ${ctx.summary.workoutsTotal} sessions`
        : inDanger
          ? 'Entrena antes del domingo para mantenerla'
          : `Mejor: ${best} sem. · ${ctx.summary.workoutsTotal} sesiones`;

      return {
        relevance,
        card: {
          id: 'streak',
          title: en ? 'Weekly streak' : 'Racha semanal',
          icon: 'flame',
          accent: 'orange',
          value: streak,
          decimals: 0,
          unit: en ? 'wk' : 'sem.',
          subtitle,
          severity,
          reason,
        },
      };
    },
  },
  {
    id: 'volume_trend',
    title: 'Volumen semanal',
    description: 'Tonelaje levantado esta semana con tendencia de 8 semanas.',
    titleEn: 'Weekly volume',
    descriptionEn: 'Tonnage lifted this week with an 8-week trend.',
    defaultIcon: 'award',
    defaultAccent: 'amber',
    emptyHint: 'Registra series con peso para verlo',
    emptyHintEn: 'Log weighted sets to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const weeklyVolumes: number[] = [];
      for (let i = 7; i >= 0; i -= 1) {
        const mon = shiftDateIso(ctx.weekMonday, -7 * i);
        const sun = i === 0 ? ctx.todayIso : shiftDateIso(mon, 6);
        weeklyVolumes.push(round1(computeVolumeBetween(ctx.sets90d, mon, sun)));
      }
      const total8w = weeklyVolumes.reduce((a, b) => a + b, 0);
      if (total8w <= 0) return null;

      const currVol = weeklyVolumes[7]!;
      const prev4 = weeklyVolumes.slice(3, 7);
      const prev4Avg = mean(prev4) ?? 0;
      const daysElapsed = daysBetweenInclusive(ctx.weekMonday, ctx.todayIso);
      const expectedSoFar = prev4Avg > 0 ? (prev4Avg * daysElapsed) / 7 : 0;
      const deltaPct =
        expectedSoFar > 0 ? round1(((currVol - expectedSoFar) / expectedSoFar) * 100) : null;
      const direction: 'up' | 'down' | 'flat' =
        deltaPct === null || Math.abs(deltaPct) < 2 ? 'flat' : deltaPct > 0 ? 'up' : 'down';

      const inTons = currVol >= 1000;
      const value = inTons ? round1(currVol / 1000) : Math.round(currVol);
      const unit = inTons ? 't' : 'kg';
      const decimals = inTons ? 1 : 0;

      const isPositiveAlert = deltaPct !== null && deltaPct >= 30 && daysElapsed >= 3;
      const isNegativeAlert = deltaPct !== null && deltaPct <= -30 && daysElapsed >= 3;
      const relevance = isPositiveAlert || isNegativeAlert ? 50 : 10;
      const severity: BannerCardDTO['severity'] = isPositiveAlert
        ? 'positive'
        : isNegativeAlert
          ? 'warning'
          : 'info';
      const reason = isPositiveAlert
        ? en
          ? 'Volume up'
          : 'Subida de volumen'
        : isNegativeAlert
          ? en
            ? 'Volume down'
            : 'Bajada de volumen'
          : null;

      return {
        relevance,
        card: {
          id: 'volume_trend',
          title: en ? 'Weekly volume' : 'Volumen semanal',
          icon: 'award',
          accent: 'amber',
          value,
          decimals,
          unit,
          subtitle: en
            ? `4-wk avg: ${formatVolShort(prev4Avg)} · ${formatVolShort(ctx.summary.volumeKgThisMonth)} mo`
            : `Media 4 sem: ${formatVolShort(prev4Avg)} · ${formatVolShort(ctx.summary.volumeKgThisMonth)} mes`,
          severity,
          reason,
          trend: deltaPct !== null ? { deltaPct, direction, goodWhen: 'up' } : null,
          sparkline: weeklyVolumes,
        },
      };
    },
  },
  {
    id: 'weight_trend',
    title: 'Peso corporal',
    description: 'Último registro de peso, evolución de 30 días y distancia al objetivo.',
    titleEn: 'Body weight',
    descriptionEn: 'Latest weigh-in, 30-day trend and distance to your goal.',
    defaultIcon: 'scale',
    defaultAccent: 'cyan',
    emptyHint: 'Registra tu peso para verlo',
    emptyHintEn: 'Log your weight to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const latestWeight = ctx.summary.latestWeightKg;
      if (latestWeight == null) return null;

      const cutoff30 = shiftDateIso(ctx.todayIso, -29);
      const sparkline = ctx.weights60d
        .filter((w) => w.date_iso >= cutoff30)
        .map((w) => round1(w.weight_kg));

      const latestRow = ctx.weights60d[ctx.weights60d.length - 1];
      let delta7d: number | null = null;
      if (latestRow) {
        const target7 = shiftDateIso(latestRow.date_iso, -7);
        const min7 = shiftDateIso(latestRow.date_iso, -14);
        const max7 = shiftDateIso(latestRow.date_iso, -3);
        const candidates = ctx.weights60d.filter(
          (w) => w.date_iso >= min7 && w.date_iso <= max7
        );
        if (candidates.length > 0) {
          let best = candidates[0]!;
          let bestDist = Math.abs(daysDiff(best.date_iso, target7));
          for (const c of candidates) {
            const dist = Math.abs(daysDiff(c.date_iso, target7));
            if (dist < bestDist) {
              best = c;
              bestDist = dist;
            }
          }
          delta7d = round1(latestRow.weight_kg - best.weight_kg);
        }
      }

      const d30 = ctx.summary.weightDelta30dKg;
      let deltaPct: number | null = null;
      let direction: 'up' | 'down' | 'flat' = 'flat';
      if (d30 != null) {
        const ref30 = latestWeight - d30;
        if (ref30 > 0) {
          deltaPct = round1((d30 / ref30) * 100);
        }
        direction = Math.abs(d30) < 0.1 ? 'flat' : d30 > 0 ? 'up' : 'down';
      }

      let goodWhen: 'up' | 'down' | 'neutral' = 'neutral';
      if (ctx.goalWeightKg != null) {
        if (ctx.goalWeightKg < latestWeight - 0.3) goodWhen = 'down';
        else if (ctx.goalWeightKg > latestWeight + 0.3) goodWhen = 'up';
      }

      const deltaStr =
        d30 != null
          ? `${d30 > 0 ? '+' : ''}${round1(d30)} kg vs ~30d`
          : en
            ? 'No 30d history'
            : 'Sin histórico de 30d';
      const goalStr =
        ctx.goalWeightKg != null
          ? en
            ? ` · ${round1(Math.abs(latestWeight - ctx.goalWeightKg))} kg from goal`
            : ` · a ${round1(Math.abs(latestWeight - ctx.goalWeightKg))} kg del objetivo`
          : '';

      const rapidChange = delta7d != null && Math.abs(delta7d) >= 1;
      const relevance = rapidChange ? 60 : 10;

      return {
        relevance,
        card: {
          id: 'weight_trend',
          title: en ? 'Body weight' : 'Peso corporal',
          icon: 'scale',
          accent: 'cyan',
          value: round1(latestWeight),
          decimals: 1,
          unit: 'kg',
          subtitle: `${deltaStr}${goalStr}`,
          severity: 'info',
          reason: rapidChange ? (en ? 'Rapid weight change' : 'Cambio rápido de peso') : null,
          trend: d30 != null ? { deltaPct, direction, goodWhen } : null,
          sparkline: sparkline.length >= 2 ? sparkline : null,
        },
      };
    },
  },
  {
    id: 'readiness',
    title: 'Recuperación',
    description: 'Preparación diaria calculada con HRV, FC en reposo y deuda de sueño.',
    titleEn: 'Readiness',
    descriptionEn: 'Daily readiness from HRV, resting HR and sleep debt.',
    defaultIcon: 'heart',
    defaultAccent: 'sky',
    emptyHint: 'Conecta Google Health para verlo',
    emptyHintEn: 'Connect Google Health to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const yesterday = shiftDateIso(ctx.todayIso, -1);
      const recentCandidates = ctx.healthLogs35d
        .filter(
          (r) =>
            (r.date_iso === ctx.todayIso || r.date_iso === yesterday) &&
            (r.hrv_ms != null || r.resting_hr_bpm != null || r.sleep_minutes != null)
        )
        .sort((a, b) => b.date_iso.localeCompare(a.date_iso));
      const latest = recentCandidates[0];
      if (!latest) return null;

      const baseStart = shiftDateIso(latest.date_iso, -29);
      const baseEnd = latest.date_iso;
      const baseRows = ctx.healthLogs35d.filter(
        (r) => r.date_iso >= baseStart && r.date_iso <= baseEnd
      );
      const hrvVals = baseRows
        .map((r) => r.hrv_ms)
        .filter((v): v is number => v != null && v > 0);
      const rhrVals = baseRows
        .map((r) => r.resting_hr_bpm)
        .filter((v): v is number => v != null && v > 0);

      const hrvCurrent = latest.hrv_ms != null ? round1(latest.hrv_ms) : null;
      const rhrCurrent = latest.resting_hr_bpm != null ? Math.round(latest.resting_hr_bpm) : null;
      const hrvZ = computeRobustZScore(hrvCurrent, hrvVals);
      const rhrZ = computeRobustZScore(rhrCurrent, rhrVals, ROBUST_Z_MIN_SCALE.rhrBpm);
      const respVals = baseRows
        .map((r) => r.respiratory_rate_brpm)
        .filter((v): v is number => v != null && v > 0);
      const respiratoryZ = computeRobustZScore(
        latest.respiratory_rate_brpm,
        respVals,
        ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
      );
      const skinTempDeltaC = latest.skin_temp_deviation_c ?? null;

      const weekStart = shiftDateIso(latest.date_iso, -6);
      const sleep7d = ctx.healthLogs35d
        .filter((r) => r.date_iso >= weekStart && r.date_iso <= latest.date_iso)
        .map((r) => r.sleep_minutes)
        .filter((v): v is number => v != null && v > 0);
      const sleepDebt7dMin =
        sleep7d.length >= 3
          ? Math.round(
              Math.max(
                0,
                sleep7d.reduce((acc, m) => acc + (ctx.goalSleepMinutes - m), 0)
              )
            )
          : null;

      const readiness = computeReadinessFromScores({
        hrvZ,
        rhrZ,
        sleepDebt7dMin,
        respiratoryZ,
        skinTempDeltaC,
        spo2AvgPct: latest.spo2_avg_pct ?? null,
      });
      if (readiness.score === null) return null;

      const hrvBase = mean(hrvVals);
      const parts: string[] = [];
      if (latest.hrv_ms != null) {
        parts.push(
          hrvBase != null
            ? `HRV ${Math.round(latest.hrv_ms)} ms (base ${Math.round(hrvBase)})`
            : `HRV ${Math.round(latest.hrv_ms)} ms`
        );
      }
      if (latest.sleep_minutes != null && latest.sleep_minutes > 0) {
        parts.push(
          en ? `sleep ${round1(latest.sleep_minutes / 60)}h` : `sueño ${round1(latest.sleep_minutes / 60)}h`
        );
      } else if (latest.resting_hr_bpm != null) {
        parts.push(
          en ? `HR ${Math.round(latest.resting_hr_bpm)} bpm` : `FC ${Math.round(latest.resting_hr_bpm)} ppm`
        );
      }

      let relevance = 25;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      let subtitle =
        parts.join(' · ') || (en ? 'Biometric signals active' : 'Señales biométricas activas');

      if (readiness.label === 'baja') {
        relevance = 95;
        severity = 'alert';
        reason = en ? 'Low readiness' : 'Recuperación baja';
        const lightMsg = en ? 'Light session or mobility' : 'Sesión ligera o movilidad';
        subtitle = parts.length > 0 ? `${lightMsg} · ${parts.join(' · ')}` : lightMsg;
      } else if (readiness.label === 'alta') {
        relevance = 55;
        severity = 'positive';
        reason = en ? 'High readiness' : 'Buena recuperación';
      }

      return {
        relevance,
        card: {
          id: 'readiness',
          title: en ? 'Readiness' : 'Recuperación',
          icon: 'heart',
          accent: readiness.label === 'baja' ? 'rose' : 'sky',
          value: readiness.score,
          decimals: 0,
          unit: '/ 100',
          subtitle,
          severity,
          reason,
        },
      };
    },
  },
  {
    id: 'sleep_last_night',
    title: 'Sueño anoche',
    description: 'Horas dormidas anoche frente a tu objetivo y media de 7 días.',
    titleEn: 'Sleep last night',
    descriptionEn: 'Hours slept last night vs. your goal and 7-day average.',
    defaultIcon: 'moon',
    defaultAccent: 'violet',
    emptyHint: 'Conecta Google Health para verlo',
    emptyHintEn: 'Connect Google Health to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const yesterday = shiftDateIso(ctx.todayIso, -1);
      const sleepRow = ctx.healthLogs35d
        .filter(
          (r) =>
            (r.date_iso === ctx.todayIso || r.date_iso === yesterday) &&
            r.sleep_minutes != null &&
            r.sleep_minutes > 0
        )
        .sort((a, b) => b.date_iso.localeCompare(a.date_iso))[0];
      if (!sleepRow || sleepRow.sleep_minutes == null) return null;

      const sleepMin = sleepRow.sleep_minutes;
      const weekStart = shiftDateIso(sleepRow.date_iso, -6);
      const vals7d = ctx.healthLogs35d
        .filter((r) => r.date_iso >= weekStart && r.date_iso <= sleepRow.date_iso)
        .map((r) => r.sleep_minutes)
        .filter((v): v is number => v != null && v > 0);
      const avg7d = mean(vals7d);

      const deficitMin = ctx.goalSleepMinutes - sleepMin;
      const hours = round1(sleepMin / 60);
      const goalH = round1(ctx.goalSleepMinutes / 60);
      const avg7H = avg7d != null ? `${round1(avg7d / 60)}h` : '—';

      let trend: BannerCardDTO['trend'] = null;
      if (avg7d != null && avg7d > 0) {
        const deltaPct = round1(((sleepMin - avg7d) / avg7d) * 100);
        trend = {
          deltaPct,
          direction: Math.abs(deltaPct) < 2 ? 'flat' : deltaPct > 0 ? 'up' : 'down',
          goodWhen: 'up',
        };
      }

      const lowSleep = deficitMin > 60;
      const relevance = lowSleep ? 70 : 15;
      const severity: BannerCardDTO['severity'] = lowSleep
        ? 'warning'
        : sleepMin >= ctx.goalSleepMinutes
          ? 'positive'
          : 'info';

      return {
        relevance,
        card: {
          id: 'sleep_last_night',
          title: en ? 'Sleep last night' : 'Sueño anoche',
          icon: 'moon',
          accent: 'violet',
          value: hours,
          decimals: 1,
          unit: 'h',
          subtitle: en ? `Goal ${goalH}h · 7d avg: ${avg7H}` : `Objetivo ${goalH}h · media 7d: ${avg7H}`,
          severity,
          reason: lowSleep ? (en ? 'Sleep deficit' : 'Déficit de sueño') : null,
          trend,
        },
      };
    },
  },
  {
    id: 'last_pr',
    title: 'Último PR',
    description: 'Tu marca personal más reciente con 1RM estimado.',
    titleEn: 'Latest PR',
    descriptionEn: 'Your most recent personal record with estimated 1RM.',
    defaultIcon: 'trophy',
    defaultAccent: 'amber',
    emptyHint: 'Registra entrenos para verlo',
    emptyHintEn: 'Log workouts to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const pr = ctx.lastPr;
      if (!pr) return null;

      const daysAgo = Math.max(0, daysDiff(pr.date_iso, ctx.todayIso));
      const e1rm = computeEstimated1Rm(pr.weight_kg, pr.reps);
      const agoLabel = en
        ? daysAgo === 0
          ? 'today'
          : daysAgo === 1
            ? 'yesterday'
            : `${daysAgo}d ago`
        : daysAgo === 0
          ? 'hoy'
          : daysAgo === 1
            ? 'ayer'
            : `hace ${daysAgo} d`;

      let value: string;
      if (pr.load_mode === 'weight') {
        value = `${round1(pr.weight_kg)} kg × ${pr.reps}`;
      } else if (pr.load_mode === 'assisted') {
        value =
          pr.weight_kg > 0
            ? `-${round1(pr.weight_kg)} kg × ${pr.reps}`
            : `0 kg ${en ? 'assist' : 'asist.'} × ${pr.reps}`;
      } else if (pr.load_mode === 'custom_number') {
        const unitSuffix = pr.load_unit ? ` ${pr.load_unit}` : '';
        value = `${round1(pr.weight_kg)}${unitSuffix} × ${pr.reps}`;
      } else {
        value = `${pr.reps} reps`;
      }
      const subtitle =
        pr.load_mode === 'weight'
          ? `${pr.exercise_name} · e1RM ${round1(e1rm)} kg · ${agoLabel}`
          : `${pr.exercise_name} · ${agoLabel}`;

      let relevance = 5;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      if (daysAgo <= 3) {
        relevance = 85;
        severity = 'positive';
        reason = en ? 'New PR' : 'Nuevo PR';
      } else if (daysAgo <= 7) {
        relevance = 40;
        severity = 'positive';
        reason = en ? 'Recent PR' : 'PR reciente';
      }

      return {
        relevance,
        card: {
          id: 'last_pr',
          title: en ? 'Latest PR' : 'Último PR',
          icon: 'trophy',
          accent: 'amber',
          value,
          subtitle,
          severity,
          reason,
        },
      };
    },
  },
  {
    id: 'neglected_muscle',
    title: 'Músculo olvidado',
    description: 'El grupo muscular que lleva más días sin recibir trabajo directo.',
    titleEn: 'Neglected muscle',
    descriptionEn: 'The muscle group with the longest gap since direct work.',
    defaultIcon: 'target',
    defaultAccent: 'orange',
    emptyHint: 'Registra entrenos para verlo',
    emptyHintEn: 'Log workouts to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const lastByGroup = new Map<string, string>();
      for (const s of ctx.sets90d) {
        if (!MUSCLE_GROUPS_TRACKED.has(s.muscle_group)) continue;
        const prev = lastByGroup.get(s.muscle_group);
        if (!prev || s.date_iso > prev) {
          lastByGroup.set(s.muscle_group, s.date_iso);
        }
      }
      const climbingRouteWorkoutIds = new Set(ctx.climbingRoutes90d.map((r) => r.workout_id));
      for (const w of ctx.workouts90d) {
        if (
          !climbingRouteWorkoutIds.has(w.id) &&
          classifyWorkoutActivity(w.source, w.exercise_type, w.name) !== 'indoor_climbing'
        ) {
          continue;
        }
        for (const group of ['forearms', 'back', 'biceps'] as const) {
          const prev = lastByGroup.get(group);
          if (!prev || w.date_iso > prev) {
            lastByGroup.set(group, w.date_iso);
          }
        }
      }
      for (const [group, lastHistoricalIso] of ctx.routineNeglectedLastDates.entries()) {
        if (!MUSCLE_GROUPS_TRACKED.has(group) || lastByGroup.has(group)) continue;
        lastByGroup.set(group, lastHistoricalIso ?? shiftDateIso(ctx.todayIso, -90));
      }
      if (lastByGroup.size === 0) return null;

      let oldestGroup = '';
      let maxDays = -1;
      for (const [group, lastIso] of lastByGroup.entries()) {
        const d = Math.max(0, daysDiff(lastIso, ctx.todayIso));
        if (d > maxDays) {
          maxDays = d;
          oldestGroup = group;
        }
      }

      const label = en
        ? getLocalizedMuscleGroupLabel(oldestGroup as MuscleGroup, 'en')
        : (MUSCLE_LABELS_ES[oldestGroup] ?? oldestGroup);
      let relevance = 5;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      if (maxDays >= 10) {
        relevance = 65;
        severity = 'warning';
        reason = en ? 'Overdue group' : 'Grupo atrasado';
      } else if (maxDays >= 7) {
        relevance = 45;
        reason = en ? 'Due for work' : 'Toca darle caña';
      }

      return {
        relevance,
        card: {
          id: 'neglected_muscle',
          title: en ? 'Neglected muscle' : 'Músculo olvidado',
          icon: 'target',
          accent: 'orange',
          value: maxDays,
          decimals: 0,
          unit: en ? (maxDays === 1 ? 'day' : 'days') : maxDays === 1 ? 'día' : 'días',
          subtitle: en ? `${label} without direct work` : `${label} sin entrenar directo`,
          severity,
          reason,
        },
      };
    },
  },
];
