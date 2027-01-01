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
  formatLocalizedClimbingRouteLabel,
  formatLocalizedClimbingRouteShortBadge,
} from '../../../shared/domain-i18n.js';
import { normalizeClimbingColors } from '../../../shared/climbing.js';
import { classifyWorkoutActivity, computeEstimated1Rm, type FitnessService } from '../fitness.js';
import type { SettingsService } from '../settings.js';

import {
  computeBestWeeklyStreak,
  computeVolumeBetween,
  daysDiff,
  formatVolShort,
  hashSeed,
  MUSCLE_GROUPS_TRACKED,
  MUSCLE_LABELS_ES,
  parseBannerColors,
  placeholderCard,
  weekdayMondayFirst,
  type BannerContext,
  type RoutineLastRow,
  type WidgetDefinition,
} from './helpers.js';

export const WIDGET_CATALOG_PART2: WidgetDefinition[] = [
  {
    id: 'next_workout',
    title: 'Siguiente sesión',
    description: 'Rutina sugerida que lleva más tiempo sin hacerse, con inicio rápido.',
    titleEn: 'Next workout',
    descriptionEn: 'Suggested routine that has waited the longest, with quick start.',
    defaultIcon: 'play',
    defaultAccent: 'emerald',
    emptyHint: 'Crea una rutina para ver sugerencias',
    emptyHintEn: 'Create a routine to see suggestions',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      if (ctx.routines.length === 0) return null;

      let chosen: RoutineLastRow | null = null;
      let cycleLabel: string | null = null;

      if (ctx.routineRecommendationMode === 'fixed_sequence' && ctx.routineSequence.length > 0) {
        const res = resolveNextRoutineInSequence({
          sequence: ctx.routineSequence,
          activeRoutineIds: ctx.routines.map((r) => r.id),
          workoutsAsc: ctx.cycleWorkoutsAsc,
          skipPolicy: ctx.routineSequenceSkipPolicy,
        });
        if (res) {
          chosen = ctx.routines.find((r) => r.id === res.routineId) ?? null;
          cycleLabel = en
            ? res.recoveredSkipped
              ? `Pending Day ${res.position}/${res.length}`
              : `Cycle Day ${res.position}/${res.length}`
            : res.recoveredSkipped
              ? `Pendiente Día ${res.position}/${res.length}`
              : `Ciclo Día ${res.position}/${res.length}`;
        }
      }

      if (!chosen) {
        // Routines are ordered so null last_date_iso comes first, then oldest last_date_iso
        const sorted = [...ctx.routines].sort((a, b) => {
          if (a.last_date_iso === null && b.last_date_iso !== null) return -1;
          if (a.last_date_iso !== null && b.last_date_iso === null) return 1;
          if (a.last_date_iso && b.last_date_iso && a.last_date_iso !== b.last_date_iso) {
            return a.last_date_iso.localeCompare(b.last_date_iso);
          }
          return a.sort_order - b.sort_order || a.id - b.id;
        });
        chosen = sorted[0]!;
      }

      const lastWorkoutDate =
        ctx.allWorkoutDates.length > 0
          ? ctx.allWorkoutDates[ctx.allWorkoutDates.length - 1]!
          : null;
      const daysSinceAny = lastWorkoutDate
        ? Math.max(0, daysDiff(lastWorkoutDate, ctx.todayIso))
        : null;

      const routineLastText = chosen.last_date_iso
        ? (() => {
            const d = Math.max(0, daysDiff(chosen.last_date_iso, ctx.todayIso));
            if (en) return d === 0 ? 'last today' : d === 1 ? 'last yesterday' : `last ${d}d ago`;
            return d === 0 ? 'última hoy' : d === 1 ? 'última ayer' : `última hace ${d} d`;
          })()
        : en
          ? 'not started yet'
          : 'sin estrenar';
      const anyText = en
        ? daysSinceAny == null
          ? 'No workouts yet'
          : daysSinceAny === 0
            ? 'Trained today'
            : daysSinceAny === 1
              ? 'Last workout yesterday'
              : `${daysSinceAny} days since last workout`
        : daysSinceAny == null
          ? 'Aún sin sesiones'
          : daysSinceAny === 0
            ? 'Entrenaste hoy'
            : daysSinceAny === 1
              ? 'Último entreno ayer'
              : `${daysSinceAny} días sin entrenar`;

      const subtitle = cycleLabel
        ? `${cycleLabel} · ${routineLastText}`
        : `${anyText} · ${routineLastText}`;

      let relevance = 10;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      if (daysSinceAny != null && daysSinceAny >= 3) {
        relevance = 80;
        severity = 'warning';
        reason = en ? 'Time to train' : 'Toca entrenar';
      } else if (daysSinceAny != null && daysSinceAny >= 2) {
        relevance = 40;
        reason = en ? 'Ready to go' : 'Listo para volver';
      }

      return {
        relevance,
        card: {
          id: 'next_workout',
          title: en ? 'Next workout' : 'Siguiente sesión',
          icon: 'play',
          accent: 'emerald',
          value: chosen.name,
          subtitle,
          severity,
          reason,
          action: {
            type: 'start_routine',
            routineId: chosen.id,
            label: en ? 'Start' : 'Empezar',
          },
        },
      };
    },
  },
  {
    id: 'acwr',
    title: 'Carga (ACWR)',
    description: 'Ratio carga aguda (7d) frente a crónica (28d) combinando fuerza, escalada y cardio.',
    titleEn: 'Load (ACWR)',
    descriptionEn: 'Acute (7d) to chronic (28d) load ratio combining strength, climbing and cardio.',
    defaultIcon: 'activity',
    defaultAccent: 'amber',
    emptyHint: 'Registra entrenos para verlo',
    emptyHintEn: 'Log workouts to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const setsByWorkout = new Map<
        number,
        Array<{ isCompleted: boolean; setType: string; rir: number | null; muscleGroup: string }>
      >();
      for (const s of ctx.sets90d) {
        const list = setsByWorkout.get(s.workout_id);
        const item = {
          isCompleted: true,
          setType: s.set_type,
          rir: s.rir ?? null,
          muscleGroup: s.muscle_group,
        };
        if (list) list.push(item);
        else setsByWorkout.set(s.workout_id, [item]);
      }

      const routesByWorkout = new Map<
        number,
        Array<{ gradeScore: number; isCompleted: boolean; attempts: number }>
      >();
      for (const r of ctx.climbingRoutes90d) {
        const list = routesByWorkout.get(r.workout_id);
        const item = {
          gradeScore: r.grade_score,
          isCompleted: r.is_completed === 1,
          attempts: r.attempts,
        };
        if (list) list.push(item);
        else routesByWorkout.set(r.workout_id, [item]);
      }

      const entries: TrainingAcwrEntry[] = [];
      let earliestLoadDateIso: string | null = null;
      for (const w of ctx.workouts90d) {
        const wRoutes = routesByWorkout.get(w.id);
        const activityKind =
          wRoutes && wRoutes.length > 0
            ? 'indoor_climbing'
            : classifyWorkoutActivity(w.source, w.exercise_type, w.name);
        if (activityKind === 'walking') continue;

        const wSets = setsByWorkout.get(w.id) ?? [];
        const hasZones =
          w.hr_zone_light_sec != null ||
          w.hr_zone_moderate_sec != null ||
          w.hr_zone_vigorous_sec != null ||
          w.hr_zone_peak_sec != null;
        const loadScore = computeWorkoutLoadScore(
          {
            durationMinutes: w.duration_minutes,
            sets: wSets,
            climbingRoutes: wRoutes,
            avgHrBpm: w.avg_hr_bpm ?? null,
            activeZoneMinutes: w.active_zone_minutes ?? null,
            hrZoneMinutes: hasZones
              ? {
                  light: Math.max(0, (w.hr_zone_light_sec ?? 0) / 60),
                  moderate: Math.max(0, (w.hr_zone_moderate_sec ?? 0) / 60),
                  vigorous: Math.max(0, (w.hr_zone_vigorous_sec ?? 0) / 60),
                  peak: Math.max(0, (w.hr_zone_peak_sec ?? 0) / 60),
                }
              : null,
          },
          activityKind
        );
        if (loadScore <= 0) continue;

        entries.push({ dateIso: w.date_iso, loadScore });
        if (!earliestLoadDateIso || w.date_iso < earliestLoadDateIso) {
          earliestLoadDateIso = w.date_iso;
        }
      }

      const { acute7dLoad, chronic28dWeeklyLoad, ratio } = computeTrainingAcwr({
        entries,
        endDateIso: ctx.todayIso,
        earliestLoadDateIso,
      });
      if (ratio === null || acute7dLoad === null || chronic28dWeeklyLoad === null) {
        return null;
      }

      let relevance = 5;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      let accent: BannerAccent = 'amber';
      if (ratio > 1.5) {
        relevance = 90;
        severity = 'alert';
        reason = en ? 'Overreach' : 'Sobrecarga';
        accent = 'rose';
      } else if (ratio < 0.6) {
        relevance = 40;
        severity = 'info';
        reason = en ? 'Deload week' : 'Semana de descarga';
        accent = 'sky';
      }

      return {
        relevance,
        card: {
          id: 'acwr',
          title: en ? 'Load (ACWR)' : 'Carga (ACWR)',
          icon: 'activity',
          accent,
          value: ratio,
          decimals: 2,
          unit: 'x',
          subtitle: en
            ? `Acute ${Math.round(acute7dLoad)} pts vs base ${Math.round(chronic28dWeeklyLoad)} pts`
            : `Aguda ${Math.round(acute7dLoad)} pts vs base ${Math.round(chronic28dWeeklyLoad)} pts`,
          severity,
          reason,
        },
      };
    },
  },
  {
    id: 'plateau',
    title: 'Estancamiento',
    description: 'Ejercicio frecuente que lleva más semanas sin nuevo PR.',
    titleEn: 'Plateau',
    descriptionEn: 'Frequent lift with the longest gap since its last PR.',
    defaultIcon: 'alert',
    defaultAccent: 'amber',
    emptyHint: 'Registra entrenos para verlo',
    emptyHintEn: 'Log workouts to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const cutoff6w = shiftDateIso(ctx.todayIso, -41);
      const exWorkouts = new Map<
        number,
        { name: string; workoutIds: Set<number>; firstDate: string }
      >();
      for (const s of ctx.sets90d) {
        if (s.load_mode !== 'weight' || s.date_iso < cutoff6w) continue;
        let entry = exWorkouts.get(s.exercise_id);
        if (!entry) {
          entry = { name: s.exercise_name, workoutIds: new Set(), firstDate: s.date_iso };
          exWorkouts.set(s.exercise_id, entry);
        }
        entry.workoutIds.add(s.workout_id);
        if (s.date_iso < entry.firstDate) entry.firstDate = s.date_iso;
      }

      let bestName = '';
      let maxWeeks = -1;
      for (const [exId, info] of exWorkouts.entries()) {
        if (info.workoutIds.size < 4) continue;
        const refDate = ctx.lastPrByExercise.get(exId) ?? info.firstDate;
        const weeks = Math.max(0, Math.floor(daysDiff(refDate, ctx.todayIso) / 7));
        if (weeks > maxWeeks) {
          maxWeeks = weeks;
          bestName = info.name;
        }
      }

      if (maxWeeks < 0) return null;

      const relevance = maxWeeks >= 5 ? 50 : maxWeeks >= 4 ? 30 : 0;
      const severity: BannerCardDTO['severity'] = maxWeeks >= 5 ? 'warning' : 'info';
      const subtitle = en
        ? maxWeeks >= 5
          ? `${bestName}: consider a deload or variation`
          : `${bestName} without a recent PR`
        : maxWeeks >= 5
          ? `${bestName}: valora deload o variación`
          : `${bestName} sin PR reciente`;

      return {
        relevance,
        card: {
          id: 'plateau',
          title: en ? 'Plateau' : 'Estancamiento',
          icon: 'alert',
          accent: 'amber',
          value: maxWeeks,
          decimals: 0,
          unit: en ? 'wk' : 'sem.',
          subtitle,
          severity,
          reason: maxWeeks >= 5 ? (en ? 'Possible plateau' : 'Posible meseta') : null,
        },
      };
    },
  },
  {
    id: 'milestone',
    title: 'Próximo hito',
    description: 'Distancia al siguiente hito de sesiones totales o volumen mensual.',
    titleEn: 'Next milestone',
    descriptionEn: 'Distance to your next total sessions or monthly volume milestone.',
    defaultIcon: 'trophy',
    defaultAccent: 'emerald',
    emptyHint: 'Sin datos todavía',
    emptyHintEn: 'No data yet',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const total = ctx.summary.workoutsTotal;
      const nextSessions = (Math.floor(total / 50) + 1) * 50;
      const remSessions = nextSessions - total;
      const pctRemSessions = remSessions / 50;

      const volMonth = ctx.summary.volumeKgThisMonth;
      const nextVolKg = (Math.floor(volMonth / 5000) + 1) * 5000;
      const remVolKg = nextVolKg - volMonth;
      const pctRemVol = volMonth > 0 ? remVolKg / 5000 : 1;

      const useSessions = pctRemSessions <= pctRemVol;
      if (useSessions) {
        const close = remSessions <= 3;
        return {
          relevance: close ? 60 : 5,
          card: {
            id: 'milestone',
            title: en ? 'Next milestone' : 'Próximo hito',
            icon: 'trophy',
            accent: 'emerald',
            value: remSessions,
            decimals: 0,
            unit: en
              ? remSessions === 1
                ? 'session'
                : 'sessions'
              : remSessions === 1
                ? 'sesión'
                : 'sesiones',
            subtitle: en
              ? `To reach ${nextSessions} total sessions`
              : `Para llegar a ${nextSessions} sesiones totales`,
            severity: close ? 'positive' : 'info',
            reason: close ? (en ? 'Close milestone' : 'Hito cercano') : null,
            progress: { current: total % 50, target: 50 },
          },
        };
      }

      const close = pctRemVol <= 0.1;
      const inTons = remVolKg >= 1000;
      return {
        relevance: close ? 60 : 5,
        card: {
          id: 'milestone',
          title: en ? 'Next milestone' : 'Próximo hito',
          icon: 'trophy',
          accent: 'emerald',
          value: inTons ? round1(remVolKg / 1000) : Math.round(remVolKg),
          decimals: inTons ? 1 : 0,
          unit: inTons ? 't' : 'kg',
          subtitle: en
            ? `To reach ${round1(nextVolKg / 1000)} t this month`
            : `Para llegar a ${round1(nextVolKg / 1000)} t este mes`,
          severity: close ? 'positive' : 'info',
          reason: close ? (en ? 'Close milestone' : 'Hito cercano') : null,
          progress: { current: Math.round(volMonth % 5000), target: 5000 },
        },
      };
    },
  },
  {
    id: 'last_week_recap',
    title: 'Semana pasada',
    description: 'Sesiones y volumen completados la semana pasada frente a la anterior.',
    titleEn: 'Last week',
    descriptionEn: 'Workouts and volume completed last week vs. the week before.',
    defaultIcon: 'calendar',
    defaultAccent: 'violet',
    emptyHint: 'Sin datos todavía',
    emptyHintEn: 'No data yet',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const prevMon = shiftDateIso(ctx.weekMonday, -7);
      const prevSun = shiftDateIso(ctx.weekMonday, -1);
      const twoAgoMon = shiftDateIso(ctx.weekMonday, -14);
      const twoAgoSun = shiftDateIso(ctx.weekMonday, -8);

      const prevCount = ctx.workouts90d.filter(
        (w) => w.date_iso >= prevMon && w.date_iso <= prevSun
      ).length;
      const prevVol = computeVolumeBetween(ctx.sets90d, prevMon, prevSun);
      const twoAgoVol = computeVolumeBetween(ctx.sets90d, twoAgoMon, twoAgoSun);

      let trend: BannerCardDTO['trend'] = null;
      if (twoAgoVol > 0) {
        const deltaPct = round1(((prevVol - twoAgoVol) / twoAgoVol) * 100);
        trend = {
          deltaPct,
          direction: Math.abs(deltaPct) < 2 ? 'flat' : deltaPct > 0 ? 'up' : 'down',
          goodWhen: 'up',
        };
      }

      const relevance = ctx.dow === 0 ? 75 : ctx.dow === 1 ? 30 : 5;

      return {
        relevance,
        card: {
          id: 'last_week_recap',
          title: en ? 'Last week' : 'Semana pasada',
          icon: 'calendar',
          accent: 'violet',
          value: prevCount,
          decimals: 0,
          unit: en
            ? prevCount === 1
              ? 'session'
              : 'sessions'
            : prevCount === 1
              ? 'sesión'
              : 'sesiones',
          subtitle: en
            ? `Volume: ${formatVolShort(prevVol)} lifted`
            : `Volumen: ${formatVolShort(prevVol)} levantados`,
          severity: 'info',
          reason: ctx.dow === 0 ? (en ? 'Weekly recap' : 'Resumen semanal') : null,
          trend,
        },
      };
    },
  },
  {
    id: 'steps_today',
    title: 'Pasos hoy',
    description: 'Pasos registrados hoy frente a tu objetivo diario.',
    titleEn: 'Steps today',
    descriptionEn: 'Steps logged today vs. your daily target.',
    defaultIcon: 'footprints',
    defaultAccent: 'sky',
    emptyHint: 'Conecta Google Health para verlo',
    emptyHintEn: 'Connect Google Health to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const todayRow = ctx.healthLogs35d.find((r) => r.date_iso === ctx.todayIso);
      if (!todayRow || todayRow.steps == null) return null;

      const dailyGoal = Math.max(1, Math.round(ctx.goalStepsWeekly / 7));
      const steps = todayRow.steps;
      const met = steps >= dailyGoal;

      return {
        relevance: 10,
        card: {
          id: 'steps_today',
          title: en ? 'Steps today' : 'Pasos hoy',
          icon: 'footprints',
          accent: 'sky',
          value: steps,
          decimals: 0,
          unit: en ? 'steps' : 'pasos',
          subtitle: en
            ? `Daily goal: ${dailyGoal.toLocaleString('en-US')}`
            : `Objetivo diario: ${dailyGoal.toLocaleString('es-ES')}`,
          severity: met ? 'positive' : 'info',
          progress: { current: steps, target: dailyGoal },
        },
      };
    },
  },
  {
    id: 'year_summary',
    title: 'Resumen anual',
    description: 'Sesiones, horas acumuladas, PRs y volumen del año actual.',
    titleEn: 'Year summary',
    descriptionEn: 'Sessions, hours, PRs and tonnage for the current year.',
    defaultIcon: 'trending',
    defaultAccent: 'zinc',
    emptyHint: 'Sin datos todavía',
    emptyHintEn: 'No data yet',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const s = ctx.summary;
      return {
        relevance: 3,
        card: {
          id: 'year_summary',
          title: en ? 'Year summary' : 'Resumen anual',
          icon: 'trending',
          accent: 'zinc',
          value: s.workoutsThisYear,
          decimals: 0,
          unit: en
            ? s.workoutsThisYear === 1
              ? 'session'
              : 'sessions'
            : s.workoutsThisYear === 1
              ? 'sesión'
              : 'sesiones',
          subtitle: `${(s.minutesThisYear / 60).toFixed(1)}h · ${s.prsThisYear} PRs · ${formatVolShort(s.volumeKgThisYear)}`,
          severity: 'info',
        },
      };
    },
  },
  {
    id: 'climbing_level',
    title: 'Nivel escalada',
    description: 'Tu grado máximo reciente y récord histórico en rocódromo.',
    titleEn: 'Climbing level',
    descriptionEn: 'Your recent peak grade and all-time indoor best.',
    defaultIcon: 'mountain',
    defaultAccent: 'amber',
    emptyHint: 'Registra rutas de escalada para verlo',
    emptyHintEn: 'Log climbing routes to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      if (ctx.climbingRoutes90d.length === 0 && !ctx.bestClimbingRoute) return null;

      const cutoff30 = shiftDateIso(ctx.todayIso, -29);
      const routes30d = ctx.climbingRoutes90d.filter((r) => r.date_iso >= cutoff30);
      const completed30d = routes30d.filter((r) => r.is_completed === 1);
      const completedAll = ctx.climbingRoutes90d.filter((r) => r.is_completed === 1);
      const pool =
        completed30d.length > 0
          ? completed30d
          : completedAll.length > 0
            ? completedAll
            : ctx.climbingRoutes90d;

      let bestRecent = pool[0] ?? ctx.bestClimbingRoute!;
      for (const r of pool) {
        if (r.grade_score >= bestRecent.grade_score) {
          bestRecent = r;
        }
      }

      const recentLabel = formatLocalizedClimbingRouteShortBadge(
        {
          colors: parseBannerColors(bestRecent.colors_json),
          manualGrade: bestRecent.manual_grade,
        },
        ctx.locale
      );

      const bestHist = ctx.bestClimbingRoute ?? bestRecent;
      const histLabel = formatLocalizedClimbingRouteLabel(
        {
          colors: parseBannerColors(bestHist.colors_json),
          manualGrade: bestHist.manual_grade,
        },
        ctx.locale
      );

      const scoreByWorkout = new Map<number, { dateIso: string; startedAt: number; score: number }>();
      for (const r of ctx.climbingRoutes90d) {
        if (r.is_completed !== 1 && completedAll.length > 0) continue;
        const cur = scoreByWorkout.get(r.workout_id);
        if (!cur || r.grade_score > cur.score) {
          scoreByWorkout.set(r.workout_id, {
            dateIso: r.date_iso,
            startedAt: r.started_at,
            score: r.grade_score,
          });
        }
      }
      const sparkline = [...scoreByWorkout.values()]
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso) || a.startedAt - b.startedAt)
        .map((x) => x.score);

      const lastPrDays = ctx.lastClimbingPr
        ? Math.max(0, daysDiff(ctx.lastClimbingPr.date_iso, ctx.todayIso))
        : null;
      const lastRouteDays = Math.max(0, daysDiff(bestRecent.date_iso, ctx.todayIso));

      let relevance = 14;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      if (lastPrDays !== null && lastPrDays <= 3) {
        relevance = 88;
        severity = 'positive';
        reason = en ? 'New peak' : 'Nuevo techo';
      } else if (lastPrDays !== null && lastPrDays <= 7) {
        relevance = 48;
        severity = 'positive';
        reason = en ? 'Gym PR' : 'PR en rocódromo';
      } else if (lastRouteDays <= 1) {
        relevance = 38;
        reason = en ? 'Recent session' : 'Sesión reciente';
      }

      const subtitle = en
        ? completed30d.length > 0
          ? `${completed30d.length} sent (30d) · Best: ${histLabel}`
          : `All-time best: ${histLabel}`
        : completed30d.length > 0
          ? `${completed30d.length} encadenadas (30d) · Récord: ${histLabel}`
          : `Récord histórico: ${histLabel}`;

      return {
        relevance,
        card: {
          id: 'climbing_level',
          title: en ? 'Climbing level' : 'Nivel escalada',
          icon: 'mountain',
          accent: 'amber',
          value: recentLabel,
          subtitle,
          severity,
          reason,
          sparkline: sparkline.length >= 2 ? sparkline : null,
        },
      };
    },
  },
  {
    id: 'climbing_summary',
    title: 'Rocódromo',
    description: 'Actividad de escalada en 30 días, rutas encadenadas y recordatorio de sesión.',
    titleEn: 'Climbing gym',
    descriptionEn: '30-day climbing activity, routes sent and session reminder.',
    defaultIcon: 'mountain',
    defaultAccent: 'orange',
    emptyHint: 'Registra una sesión de escalada para verlo',
    emptyHintEn: 'Log a climbing session to see this',
    build: (ctx) => {
      const en = ctx.locale === 'en';
      const climbingRouteWorkoutIds = new Set(ctx.climbingRoutes90d.map((r) => r.workout_id));
      const climbingWorkouts = ctx.workouts90d.filter(
        (w) =>
          climbingRouteWorkoutIds.has(w.id) ||
          classifyWorkoutActivity(w.source, w.exercise_type, w.name) === 'indoor_climbing'
      );
      if (climbingWorkouts.length === 0) return null;

      const cutoff30 = shiftDateIso(ctx.todayIso, -29);
      const workouts30d = climbingWorkouts.filter((w) => w.date_iso >= cutoff30);
      const completedRoutes30d = ctx.climbingRoutes90d.filter(
        (r) => r.date_iso >= cutoff30 && r.is_completed === 1
      ).length;
      const latest = climbingWorkouts[climbingWorkouts.length - 1]!;
      const daysSince = Math.max(0, daysDiff(latest.date_iso, ctx.todayIso));
      const hours30d = round1(
        workouts30d.reduce((acc, w) => acc + w.duration_minutes, 0) / 60
      );

      const agoText = en
        ? daysSince === 0
          ? 'today'
          : daysSince === 1
            ? 'yesterday'
            : `${daysSince}d ago`
        : daysSince === 0
          ? 'hoy'
          : daysSince === 1
            ? 'ayer'
            : `hace ${daysSince} d`;

      let relevance = 12;
      let severity: BannerCardDTO['severity'] = 'info';
      let reason: string | null = null;
      let action: BannerCardDTO['action'] = null;

      if (daysSince <= 1) {
        relevance = 52;
        severity = 'info';
        reason = en ? '48h pull overlap' : 'Solape tirón 48h';
      } else if (daysSince >= 10) {
        relevance = 62;
        severity = 'warning';
        reason = en ? 'Time to climb' : 'Toca rocódromo';
        action = { type: 'start_climbing', label: en ? 'Climb' : 'Escalar' };
      } else if (daysSince >= 6) {
        relevance = 36;
        severity = 'info';
        reason = en ? 'Ready to climb' : 'Listo para escalar';
        action = { type: 'start_climbing', label: en ? 'Climb' : 'Escalar' };
      }

      const useRoutesValue = completedRoutes30d > 0;
      const value = useRoutesValue ? completedRoutes30d : workouts30d.length;
      const unit = en
        ? useRoutesValue
          ? completedRoutes30d === 1
            ? 'route (30d)'
            : 'routes (30d)'
          : workouts30d.length === 1
            ? 'session (30d)'
            : 'sessions (30d)'
        : useRoutesValue
          ? completedRoutes30d === 1
            ? 'ruta (30d)'
            : 'rutas (30d)'
          : workouts30d.length === 1
            ? 'sesión (30d)'
            : 'sesiones (30d)';
      const subtitle = en
        ? daysSince <= 1
          ? `${workouts30d.length} ses. (${hours30d}h) · last ${agoText} (protect grip/back)`
          : `${workouts30d.length} ses. in 30d (${hours30d}h) · last ${agoText}`
        : daysSince <= 1
          ? `${workouts30d.length} ses. (${hours30d}h) · última ${agoText} (cuida agarre/espalda)`
          : `${workouts30d.length} ses. en 30d (${hours30d}h) · última ${agoText}`;

      return {
        relevance,
        card: {
          id: 'climbing_summary',
          title: en ? 'Climbing gym' : 'Rocódromo',
          icon: 'mountain',
          accent: 'orange',
          value,
          decimals: 0,
          unit,
          subtitle,
          severity,
          reason,
          action,
        },
      };
    },
  },
];
