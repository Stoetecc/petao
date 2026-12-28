import type Database from 'better-sqlite3';
import { isValidIsoCalendarDate } from '../../../../shared/body-metrics.js';
import {
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  isValidDiscomfortZoneId,
  normalizeTagSlug,
} from '../../../../shared/checkins.js';
import { MUSCLE_GROUPS } from '../../../../shared/muscle-taxonomy.js';
import { COACH_RULE_STATIC_METRICS, coachHypothesisRuleSchema } from '../../../../shared/schemas.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachEvidenceItemDTO,
  CoachHypothesisRuleDTO,
  CoachRuleMetric,
  DailyMusicFeatures,
  DiscomfortZoneId,
  MuscleGroup,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import { classifyWorkoutActivity, computeEstimated1Rm } from '../../fitness.js';
import {
  computeIntraSetFatigue,
  type DayFeatureVector,
} from '../../analytics/correlations.js';
import {
  daysBetweenInclusive,
  mean,
  median,
  round1,
  round2,
  spearmanRho,
  type BodyMetricRow,
  type CoachGoals,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../../analytics/health-features.js';
import { partialSpearmanRho } from '../../analytics/synergies-v2.js';
import type { LlmToolDefinition } from '../../llm-client.js';
import type { EpisodeMemoryService } from '../memory.js';
import { sanitizeUntrustedPromptText } from '../prompts.js';
import { evaluateHypothesisRule, extractRuleMetricValue } from '../scientist.js';

import {
  toBoundedInt,
  type InvestigatorToolboxContext,
  type ToolExecutionResult,
  type ToolRuntimeContext,
} from './definitions.js';

export async function executeDomainExtraTool(
  ctx: InvestigatorToolboxContext,
  runtime: ToolRuntimeContext,
  toolName: string,
  rawArgs: Record<string, unknown>
): Promise<ToolExecutionResult | null> {
  const { toolSeq, registerEvidence } = runtime;
    if (toolName === 'inspect_climbing_sessions') {
      const limit = toBoundedInt(rawArgs.limit, 8, 1, 20);
      const climbWorkouts = [...ctx.workouts]
        .filter((w) => {
          const kind =
            (w.climbingRoutes?.length ?? 0) > 0
              ? 'indoor_climbing'
              : (w.activityKind ??
                  classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name));
          return kind === 'indoor_climbing' && w.dateIso <= ctx.rangeEnd;
        })
        .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.startedAt - a.startedAt)
        .slice(0, limit);

      const sessions = climbWorkouts.map((w) => {
        const routes = w.climbingRoutes ?? [];
        const completed = routes.filter((r) => r.isCompleted);
        const flashCount = completed.filter((r) => r.attempts <= 1).length;
        const bestPool = completed.length > 0 ? completed : routes;
        const bestRoute =
          bestPool.length > 0
            ? bestPool.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
            : null;
        return {
          dateIso: w.dateIso,
          name: sanitizeUntrustedPromptText(w.name, 140) ?? w.name,
          durationMinutes: w.durationMinutes,
          avgHrBpm: w.avgHrBpm,
          caloriesKcal: w.caloriesKcal,
          totalRoutes: routes.length,
          completedRoutes: completed.length,
          flashCount,
          bestGrade: bestRoute ? bestRoute.displayLabel : null,
          routes: routes.map((r) => ({
            routeNumber: r.routeNumber,
            grade: r.displayLabel,
            attempts: r.attempts,
            isCompleted: r.isCompleted,
            isPr: r.isPr,
            notes: sanitizeUntrustedPromptText(r.notes, 200),
          })),
          notes: sanitizeUntrustedPromptText(w.notes, 500),
        };
      });

      const eid = registerEvidence({
        id: `tool:climb:${toolSeq}`,
        kind: 'exercise',
        domain: 'escalada',
        title: `Sesiones recientes de escalada (${sessions.length})`,
        summary:
          sessions.length > 0
            ? sessions
                .slice(0, 4)
                .map(
                  (s) =>
                    `${s.dateIso}: ${s.completedRoutes}/${s.totalRoutes} rutas${s.bestGrade ? ` (máx ${s.bestGrade})` : ''}`
                )
                .join(' · ')
            : 'Sin sesiones de escalada registradas.',
        metrics: {
          sessionsCount: sessions.length,
          totalCompletedRoutes: sessions.reduce((a, s) => a + s.completedRoutes, 0),
        },
        confidence: sessions.length > 0 ? 'alta' : 'baja',
        dateIso: sessions[0]?.dateIso ?? null,
      });

      return {
        summary:
          sessions.length > 0
            ? `${sessions.length} sesiones de escalada analizadas.`
            : 'No hay sesiones de escalada registradas.',
        data: { sessions, evidenceIds: [eid] },
        evidenceIds: [eid],
      };
    }

    if (toolName === 'inspect_daily_checkins') {
      const daysWin = toBoundedInt(rawArgs.days, 30, 7, 120);
      const startIso = shiftDateIso(ctx.rangeEnd, -(daysWin - 1));
      const filterTagRaw = typeof rawArgs.tag === 'string' && rawArgs.tag.trim() ? normalizeTagSlug(rawArgs.tag) : null;
      const filterZoneRaw =
        typeof rawArgs.zone === 'string' && isValidDiscomfortZoneId(rawArgs.zone)
          ? (rawArgs.zone as DiscomfortZoneId)
          : null;

      const checkinDays = [...ctx.dayMap.values()]
        .filter((d) => d.dateIso >= startIso && d.dateIso <= ctx.rangeEnd && d.hasCheckin)
        .filter((d) => (!filterTagRaw || d.tagSet.has(filterTagRaw)))
        .filter((d) => (!filterZoneRaw || d.discomforts[filterZoneRaw] != null))
        .sort((a, b) => b.dateIso.localeCompare(a.dateIso));

      const tagCounts = new Map<string, number>();
      const zoneCounts = new Map<DiscomfortZoneId, { days: number; maxSeverity: number; lastDateIso: string }>();
      const energies: number[] = [];
      const stresses: number[] = [];

      for (const d of checkinDays) {
        if (d.perceivedEnergy != null) energies.push(d.perceivedEnergy);
        if (d.perceivedStress != null) stresses.push(d.perceivedStress);
        for (const slug of d.tags) {
          tagCounts.set(slug, (tagCounts.get(slug) ?? 0) + 1);
        }
        for (const z of DISCOMFORT_ZONE_IDS) {
          const sev = d.discomforts[z];
          if (!sev) continue;
          const prev = zoneCounts.get(z);
          if (!prev) {
            zoneCounts.set(z, { days: 1, maxSeverity: sev, lastDateIso: d.dateIso });
          } else {
            prev.days += 1;
            if (sev > prev.maxSeverity) prev.maxSeverity = sev;
          }
        }
      }

      const avgEnergy =
        energies.length > 0 ? round1(energies.reduce((a, b) => a + b, 0) / energies.length) : null;
      const avgStress =
        stresses.length > 0 ? round1(stresses.reduce((a, b) => a + b, 0) / stresses.length) : null;

      const tagFrequency = [...tagCounts.entries()]
        .map(([slug, count]) => ({
          slug,
          label: ctx.tagLabels?.[slug] ?? DEFAULT_TAG_BY_SLUG[slug]?.label ?? slug,
          count,
        }))
        .sort((a, b) => b.count - a.count);

      const discomfortTimeline = [...zoneCounts.entries()]
        .map(([zone, info]) => ({
          zone,
          label: DISCOMFORT_ZONE_BY_ID[zone].label,
          days: info.days,
          maxSeverity: info.maxSeverity,
          lastDateIso: info.lastDateIso,
        }))
        .sort((a, b) => b.maxSeverity - a.maxSeverity || b.days - a.days);

      const eid = registerEvidence({
        id: `tool:checkins:${toolSeq}`,
        kind: 'checkin',
        domain: 'check-in diario',
        title: `Check-ins diarios (${daysWin}d)`,
        summary:
          checkinDays.length > 0
            ? `${checkinDays.length} registros · Energía media ${avgEnergy ?? '—'}/5 · Estrés medio ${avgStress ?? '—'}/5`
            : 'Sin check-ins registrados en la ventana.',
        metrics: {
          daysWithCheckin: checkinDays.length,
          avgEnergy,
          avgStress,
        },
        n: checkinDays.length,
        confidence: checkinDays.length >= 7 ? 'alta' : 'media',
        dateIso: checkinDays[0]?.dateIso ?? null,
      });

      return {
        summary:
          checkinDays.length > 0
            ? `${checkinDays.length} check-ins en ${daysWin}d (Energía ${avgEnergy ?? '—'}/5, Estrés ${avgStress ?? '—'}/5).`
            : `Sin check-ins en los últimos ${daysWin} días.`,
        data: {
          daysWindow: daysWin,
          totalCheckins: checkinDays.length,
          avgEnergy,
          avgStress,
          tagFrequency,
          discomfortTimeline,
          recentDays: checkinDays.slice(0, 14).map((d) => ({
            dateIso: d.dateIso,
            energyScore: d.perceivedEnergy,
            stressScore: d.perceivedStress,
            tags: d.tags,
            discomforts: d.discomforts,
          })),
          evidenceIds: [eid],
        },
        evidenceIds: [eid],
      };
    }

    if (toolName === 'inspect_music_physiology') {
      const mode = rawArgs.mode === 'workouts' ? 'workouts' : 'pre_sleep';
      const daysWin = toBoundedInt(rawArgs.days, 60, 14, 180);
      const minIso = shiftDateIso(ctx.rangeEnd, -(daysWin - 1));
      const daysInWin = [...ctx.dayMap.values()]
        .filter((d) => d.dateIso >= minIso && d.dateIso <= ctx.rangeEnd)
        .sort((a, b) => b.dateIso.localeCompare(a.dateIso));

      const med = (vals: Array<number | null | undefined>): number | null => {
        const clean = vals.filter((v): v is number => v != null && Number.isFinite(v));
        return clean.length > 0 ? round1(median(clean)!) : null;
      };
      const avg = (vals: Array<number | null | undefined>): number | null => {
        const clean = vals.filter((v): v is number => v != null && Number.isFinite(v));
        return clean.length > 0 ? round2(mean(clean)!) : null;
      };

      if (mode === 'pre_sleep') {
        const evaluated = daysInWin.filter((d) => d.preSleepListeningMin !== null);
        const withMusic = evaluated.filter((d) => d.preSleepHasMusic);
        const silent = evaluated.filter((d) => !d.preSleepHasMusic);
        const highStim = withMusic.filter(
          (d) => (d.preSleepMusicArousal ?? 0) >= 0.65 || (d.preSleepMusicEnergy ?? 0) >= 0.65
        );
        const calmMusic = withMusic.filter((d) => (d.preSleepCalmShare ?? 0) >= 0.5);
        const longSilenceGap = evaluated.filter((d) => (d.preSleepSilenceBeforeMin ?? 0) >= 30);
        const shortSilenceGap = evaluated.filter(
          (d) => d.preSleepSilenceBeforeMin != null && d.preSleepSilenceBeforeMin < 30
        );

        const moodCounts = new Map<string, number>();
        const genreCounts = new Map<string, number>();
        for (const d of withMusic) {
          const mf = ctx.musicByDate?.get(d.dateIso);
          if (mf?.preSleepDominantMood) {
            moodCounts.set(mf.preSleepDominantMood, (moodCounts.get(mf.preSleepDominantMood) ?? 0) + 1);
          }
          if (mf?.preSleepDominantMacroGenre) {
            genreCounts.set(
              mf.preSleepDominantMacroGenre,
              (genreCounts.get(mf.preSleepDominantMacroGenre) ?? 0) + 1
            );
          }
        }

        const topMoods = [...moodCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([mood, nights]) => ({ mood, nights }));
        const topMacroGenres = [...genreCounts.entries()]
          .sort((a, b) => b[1] - a[1])
          .slice(0, 4)
          .map(([macroGenre, nights]) => ({ macroGenre, nights }));

        const hrvWithMusic = med(withMusic.map((d) => d.hrvMs));
        const hrvSilent = med(silent.map((d) => d.hrvMs));
        const hrvHighStim = med(highStim.map((d) => d.hrvMs));
        const hrvCalm = med(calmMusic.map((d) => d.hrvMs));
        const deepWithMusic = med(withMusic.map((d) => d.sleepDeepPct));
        const deepSilent = med(silent.map((d) => d.sleepDeepPct));

        const eid = registerEvidence({
          id: 'music:pre-sleep',
          kind: 'correlation',
          domain: 'música y sueño',
          title: `Música 2h pre-sueño vs descanso (${daysWin}d)`,
          summary:
            evaluated.length > 0
              ? `${withMusic.length} noches con música vs ${silent.length} en silencio · HRV med: ${hrvWithMusic ?? '—'} ms vs ${hrvSilent ?? '—'} ms.`
              : 'Sin noches evaluadas con datos de música pre-sueño.',
          metrics: {
            evaluatedNights: evaluated.length,
            musicNights: withMusic.length,
            silentNights: silent.length,
            hrvMusicMedian: hrvWithMusic,
            hrvSilentMedian: hrvSilent,
            hrvHighStimMedian: hrvHighStim,
            hrvCalmMedian: hrvCalm,
            deepPctMusicMedian: deepWithMusic,
            deepPctSilentMedian: deepSilent,
          },
          unit: 'ms',
          n: evaluated.length,
          confidence: evaluated.length >= 14 ? 'alta' : evaluated.length >= 6 ? 'media' : 'baja',
          dateIso: evaluated[0]?.dateIso ?? null,
        });

        return {
          summary:
            evaluated.length > 0
              ? `Ventana 2h pre-sueño (${daysWin}d): ${withMusic.length} noches con música (HRV med ${hrvWithMusic ?? '—'} ms) vs ${silent.length} en silencio (HRV med ${hrvSilent ?? '—'} ms).`
              : `Sin datos de música pre-sueño en los últimos ${daysWin} días.`,
          data: {
            mode,
            daysWindow: daysWin,
            evaluatedNights: evaluated.length,
            withMusic: {
              n: withMusic.length,
              avgListeningMin: med(withMusic.map((d) => d.preSleepListeningMin)),
              avgBpm: med(withMusic.map((d) => d.preSleepMusicBpm)),
              avgEnergy: avg(withMusic.map((d) => d.preSleepMusicEnergy)),
              avgArousal: avg(withMusic.map((d) => d.preSleepMusicArousal)),
              hrvMedian: hrvWithMusic,
              rhrMedian: med(withMusic.map((d) => d.restingHrBpm)),
              deepSleepPctMedian: deepWithMusic,
              sleepMinutesMedian: med(withMusic.map((d) => d.sleepMinutes)),
            },
            silent: {
              n: silent.length,
              hrvMedian: hrvSilent,
              rhrMedian: med(silent.map((d) => d.restingHrBpm)),
              deepSleepPctMedian: deepSilent,
              sleepMinutesMedian: med(silent.map((d) => d.sleepMinutes)),
            },
            highStimulation: {
              n: highStim.length,
              hrvMedian: hrvHighStim,
              deepSleepPctMedian: med(highStim.map((d) => d.sleepDeepPct)),
            },
            calmMusic: {
              n: calmMusic.length,
              hrvMedian: hrvCalm,
              deepSleepPctMedian: med(calmMusic.map((d) => d.sleepDeepPct)),
            },
            silenceGap: {
              ge30Min: { n: longSilenceGap.length, hrvMedian: med(longSilenceGap.map((d) => d.hrvMs)) },
              lt30Min: { n: shortSilenceGap.length, hrvMedian: med(shortSilenceGap.map((d) => d.hrvMs)) },
            },
            topMoods,
            topMacroGenres,
            evidenceIds: [eid],
          },
          evidenceIds: [eid],
        };
      }

      // mode === 'workouts'
      const workoutDays = daysInWin.filter((d) => d.hasLoadWorkout);
      const withWorkoutMusic = workoutDays.filter((d) => d.workoutMusicEnergy != null);
      const withoutWorkoutMusic = workoutDays.filter(
        (d) => d.workoutMusicCoverage === 0 || (d.workoutMusicCoverage != null && d.workoutMusicEnergy == null)
      );
      const moodCounts = new Map<string, number>();
      for (const d of withWorkoutMusic) {
        const mf = ctx.musicByDate?.get(d.dateIso);
        if (mf?.workoutDominantMood) {
          moodCounts.set(mf.workoutDominantMood, (moodCounts.get(mf.workoutDominantMood) ?? 0) + 1);
        }
      }

      const rirWith = med(withWorkoutMusic.map((d) => d.workoutAvgRir));
      const rirWithout = med(withoutWorkoutMusic.map((d) => d.workoutAvgRir));
      const prsWith = withWorkoutMusic.reduce((acc, d) => acc + d.workoutPrCount, 0);
      const prsWithout = withoutWorkoutMusic.reduce((acc, d) => acc + d.workoutPrCount, 0);

      const eid = registerEvidence({
        id: 'music:workouts',
        kind: 'exercise',
        domain: 'música y entrenamiento',
        title: `Banda sonora en entrenamientos (${daysWin}d)`,
        summary:
          withWorkoutMusic.length > 0
            ? `${withWorkoutMusic.length} sesiones con música (BPM med ${med(withWorkoutMusic.map((d) => d.workoutMusicBpm)) ?? '—'}, ${prsWith} PRs) vs ${withoutWorkoutMusic.length} sin música.`
            : 'Sin sesiones con datos de música vinculados en la ventana.',
        metrics: {
          workoutDays: workoutDays.length,
          withMusicCount: withWorkoutMusic.length,
          withoutMusicCount: withoutWorkoutMusic.length,
          avgBpm: med(withWorkoutMusic.map((d) => d.workoutMusicBpm)),
          avgEnergy: avg(withWorkoutMusic.map((d) => d.workoutMusicEnergy)),
          rirWithMusicMedian: rirWith,
          rirWithoutMusicMedian: rirWithout,
          prsWithMusic: prsWith,
          prsWithoutMusic: prsWithout,
        },
        n: workoutDays.length,
        confidence: withWorkoutMusic.length >= 6 ? 'alta' : withWorkoutMusic.length >= 3 ? 'media' : 'baja',
        dateIso: workoutDays[0]?.dateIso ?? null,
      });

      return {
        summary:
          withWorkoutMusic.length > 0
            ? `Entrenos con música (${daysWin}d): ${withWorkoutMusic.length} sesiones, BPM mediano ${med(withWorkoutMusic.map((d) => d.workoutMusicBpm)) ?? '—'}, ${prsWith} PRs.`
            : `Sin sesiones con música registrada en los últimos ${daysWin} días.`,
        data: {
          mode,
          daysWindow: daysWin,
          totalWorkoutDays: workoutDays.length,
          withMusic: {
            n: withWorkoutMusic.length,
            bpmMedian: med(withWorkoutMusic.map((d) => d.workoutMusicBpm)),
            energyAvg: avg(withWorkoutMusic.map((d) => d.workoutMusicEnergy)),
            rirMedian: rirWith,
            prsCount: prsWith,
            cardiacEfficiencyMedian: med(withWorkoutMusic.map((d) => d.cardiacEfficiency)),
          },
          withoutMusic: {
            n: withoutWorkoutMusic.length,
            rirMedian: rirWithout,
            prsCount: prsWithout,
            cardiacEfficiencyMedian: med(withoutWorkoutMusic.map((d) => d.cardiacEfficiency)),
          },
          topMoods: [...moodCounts.entries()]
            .sort((a, b) => b[1] - a[1])
            .slice(0, 4)
            .map(([mood, sessions]) => ({ mood, sessions })),
          evidenceIds: [eid],
        },
        evidenceIds: [eid],
      };
    }

    if (toolName === 'inspect_cardio_and_gps_sessions') {
      const daysWin = toBoundedInt(rawArgs.days, 60, 7, 180);
      const limit = toBoundedInt(rawArgs.limit, 10, 1, 20);
      const onlyWithGps = rawArgs.onlyWithGps === true || rawArgs.onlyWithGps === 'true';
      const startIso = shiftDateIso(ctx.rangeEnd, -(daysWin - 1));

      const matching = ctx.workouts
        .filter((w) => {
          if (w.dateIso < startIso || w.dateIso > ctx.rangeEnd) return false;
          const kind =
            w.activityKind ??
            classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name);
          if (
            kind === 'strength' ||
            kind === 'indoor_climbing' ||
            w.sets.length > 0 ||
            (w.climbingRoutes?.length ?? 0) > 0
          ) {
            return false;
          }
          const isCardio =
            kind === 'walking' ||
            kind === 'other' ||
            (w.distanceMeters ?? 0) >= 250 ||
            Boolean(w.hasGps);
          if (!isCardio) return false;
          if (onlyWithGps && !w.hasGps) return false;
          return true;
        })
        .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.startedAt - a.startedAt);

      const totalKm = round1(
        matching.reduce((s, w) => s + (w.distanceMeters != null && w.distanceMeters > 0 ? w.distanceMeters / 1000 : 0), 0)
      );
      const totalElev = Math.round(
        matching.reduce((s, w) => s + (w.elevationGainMeters != null && w.elevationGainMeters > 0 ? w.elevationGainMeters : 0), 0)
      );
      const withGpsCount = matching.filter((w) => Boolean(w.hasGps)).length;
      const truncated = matching.length > limit;
      const filtered = matching.slice(0, limit);

      const telemetryByWorkout = new Map<
        number,
        {
          hasGpsTrack: boolean;
          cardiacDriftPct: number | null;
          elevationLossMeters: number | null;
          bestSplitPaceSecPerKm: number | null;
          splitsCount: number;
          avgCadenceSpm: number | null;
        }
      >();
      if (ctx.sqlite && filtered.length > 0) {
        try {
          const ids = filtered.map((w) => w.id);
          const placeholders = ids.map(() => '?').join(',');
          const rows = ctx.sqlite
            .prepare(
              `SELECT workout_id, has_gps_track, summary_json, splits_json
               FROM fitness_workout_telemetry
               WHERE workout_id IN (${placeholders})`
            )
            .all(...ids) as Array<{
            workout_id: number;
            has_gps_track: number;
            summary_json: string;
            splits_json: string;
          }>;
          for (const row of rows) {
            let summary: {
              cardiacDriftPct?: number | null;
              elevationLossMeters?: number | null;
              bestSplitPaceSecPerKm?: number | null;
              avgCadenceSpm?: number | null;
            } = {};
            let splitsCount = 0;
            try {
              summary = JSON.parse(row.summary_json) as typeof summary;
            } catch {
              summary = {};
            }
            try {
              const parsed = JSON.parse(row.splits_json);
              if (Array.isArray(parsed)) splitsCount = parsed.length;
            } catch {
              splitsCount = 0;
            }
            telemetryByWorkout.set(row.workout_id, {
              hasGpsTrack: row.has_gps_track === 1,
              cardiacDriftPct: summary.cardiacDriftPct ?? null,
              elevationLossMeters: summary.elevationLossMeters ?? null,
              bestSplitPaceSecPerKm: summary.bestSplitPaceSecPerKm ?? null,
              splitsCount,
              avgCadenceSpm: summary.avgCadenceSpm ?? null,
            });
          }
        } catch {
          // ignore optional telemetry read errors
        }
      }

      const sessions = filtered.map((w) => {
        const tel = telemetryByWorkout.get(w.id);
        const out: Record<string, unknown> = {
          workoutId: w.id,
          dateIso: w.dateIso,
          name: sanitizeUntrustedPromptText(w.name, 140) ?? w.name,
          durationMinutes: w.durationMinutes,
          hasGps: Boolean(w.hasGps),
          hasGpsTrack: Boolean(tel?.hasGpsTrack),
        };
        if (w.distanceMeters != null && w.distanceMeters > 0) {
          out.distanceKm = round2(w.distanceMeters / 1000);
        }
        if (w.paceSecPerKm != null) out.paceSecPerKm = w.paceSecPerKm;
        if (tel?.bestSplitPaceSecPerKm != null) {
          out.bestSplitPaceSecPerKm = tel.bestSplitPaceSecPerKm;
        }
        if (w.elevationGainMeters != null) out.elevationGainMeters = w.elevationGainMeters;
        if (tel?.elevationLossMeters != null) out.elevationLossMeters = tel.elevationLossMeters;
        if (w.steps != null) out.steps = w.steps;
        const cad = w.cadenceAvgSpm ?? tel?.avgCadenceSpm ?? null;
        if (cad != null) out.cadenceAvgSpm = cad;
        if (w.avgHrBpm != null) out.avgHrBpm = w.avgHrBpm;
        if (w.maxHrBpm != null) out.maxHrBpm = w.maxHrBpm;
        if (w.activeZoneMinutes != null) out.activeZoneMinutes = w.activeZoneMinutes;
        const drift = tel?.cardiacDriftPct ?? w.cardiacDriftPct ?? null;
        if (drift != null) out.cardiacDriftPct = drift;
        if (tel?.splitsCount) out.splitsCount = tel.splitsCount;
        const place = sanitizeUntrustedPromptText(w.routePlaceLabel, 100);
        if (place) out.routePlaceLabel = place;
        const dev = sanitizeUntrustedPromptText(w.deviceName, 80);
        if (dev) out.deviceName = dev;
        if (w.hrZones) out.hrZones = w.hrZones;
        return out;
      });

      const eid = registerEvidence({
        id: `tool:cardio:${toolSeq}`,
        kind: 'day',
        domain: 'cardio',
        title: `Sesiones cardio/GPS (${daysWin}d)`,
        summary:
          matching.length > 0
            ? `${matching.length} sesiones (${totalKm} km, +${totalElev} m desnivel)${truncated ? `; mostrando ${sessions.length} más recientes` : ''}.`
            : `Sin sesiones cardio/GPS en los últimos ${daysWin} días.`,
        metrics: {
          sessionsCount: matching.length,
          returnedCount: sessions.length,
          totalKm,
          totalElevationGainMeters: totalElev,
          withGpsCount,
        },
        n: matching.length,
        confidence: matching.length >= 3 ? 'alta' : matching.length >= 1 ? 'media' : 'baja',
        dateIso: filtered[0]?.dateIso ?? null,
      });

      return {
        summary:
          matching.length > 0
            ? `${matching.length} sesiones cardio/GPS en ${daysWin}d: ${totalKm} km acumulados, +${totalElev} m${truncated ? ` (devueltas ${sessions.length})` : ''}.`
            : `Sin sesiones cardio o con GPS en los últimos ${daysWin} días.`,
        data: {
          daysWindow: daysWin,
          totalMatchingSessions: matching.length,
          truncated,
          totalKm,
          totalElevationGainMeters: totalElev,
          withGpsCount,
          sessions,
          evidenceIds: [eid],
        },
        evidenceIds: [eid],
      };
    }

  return null;
}
