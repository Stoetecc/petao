import type Database from 'better-sqlite3';
import { isValidIsoCalendarDate } from '../../../../shared/body-metrics.js';
import {
  DEFAULT_TAG_BY_SLUG,
  DISCOMFORT_ZONE_BY_ID,
  DISCOMFORT_ZONE_IDS,
  isValidDiscomfortZoneId,
  normalizeTagSlug,
} from '../../../../shared/checkins.js';
import { STRENGTH_MUSCLE_GROUPS } from '../../../../shared/muscle-taxonomy.js';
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

export async function executeCoreAnalysisTool(
  ctx: InvestigatorToolboxContext,
  runtime: ToolRuntimeContext,
  toolName: string,
  rawArgs: Record<string, unknown>
): Promise<ToolExecutionResult | null> {
  const { toolSeq, dailyByDate, bodyByDate, registerEvidence } = runtime;
    if (toolName === 'query_conditioned_split') {
      const rule: CoachHypothesisRuleDTO = {
        condition: {
          metric: rawArgs.conditionMetric as CoachRuleMetric,
          op: rawArgs.op as CoachHypothesisRuleDTO['condition']['op'],
          ref: rawArgs.ref as CoachHypothesisRuleDTO['condition']['ref'],
          value: Number(rawArgs.value ?? 0),
        },
        conditionWindowDays: rawArgs.conditionWindowDays === 2 ? 2 : 1,
        ...(rawArgs.filterMetric
          ? {
              filter: {
                metric: rawArgs.filterMetric as CoachRuleMetric,
                op: (rawArgs.filterOp as CoachHypothesisRuleDTO['condition']['op']) ?? 'eq',
                ref: 'value',
                value: Number(rawArgs.filterValue ?? 1),
              },
            }
          : {}),
        outcome: {
          metric: rawArgs.outcomeMetric as CoachRuleMetric,
          lagDays: (Number(rawArgs.lagDays ?? 0) as 0 | 1 | 2 | 3),
          expectedDirection: rawArgs.expectedDirection === 'up' ? 'up' : 'down',
        },
        minSamplesPerGroup: 5,
      };
      const parsed = coachHypothesisRuleSchema.safeParse(rule);
      if (!parsed.success) {
        return {
          summary: `Parámetros inválidos en query_conditioned_split: ${parsed.error.message}`,
          data: { error: parsed.error.message },
          evidenceIds: [],
        };
      }
      const ev = evaluateHypothesisRule({
        rule: parsed.data,
        dayMap: ctx.dayMap,
        goals: ctx.goals,
        rangeEnd: ctx.rangeEnd,
        windowDays: 90,
      });
      const eid = registerEvidence({
        id: `tool:split:${toolSeq}`,
        kind: 'partial_correlation',
        domain: 'investigacion',
        title: `Split ${parsed.data.condition.metric} → ${parsed.data.outcome.metric} (+${parsed.data.outcome.lagDays}d)`,
        summary: ev.summary,
        metrics: {
          nA: ev.nA,
          nB: ev.nB,
          medianA: ev.medianA,
          medianB: ev.medianB,
          delta: ev.delta,
          cliffsDelta: ev.cliffsDelta,
        },
        n: ev.nA + ev.nB,
        confidence: ev.nA >= 6 && ev.nB >= 6 ? 'alta' : 'baja',
      });
      return {
        summary: ev.summary,
        data: { evidenceId: eid, evaluation: ev },
        evidenceIds: [eid],
      };
    }

    if (toolName === 'query_partial_correlation') {
      const mA = rawArgs.metricA as CoachRuleMetric;
      const mB = rawArgs.metricB as CoachRuleMetric;
      const mZ = rawArgs.controlMetric as CoachRuleMetric;
      const lagDays = toBoundedInt(rawArgs.lagDays, 0, 0, 3);
      const windowDays = toBoundedInt(rawArgs.windowDays, 90, 21, 180);
      const startIso = shiftDateIso(ctx.rangeEnd, -(windowDays - 1));
      const dates = [...ctx.dayMap.keys()].filter((d) => d >= startIso && d <= ctx.rangeEnd).sort();
      const xs: number[] = [];
      const ys: number[] = [];
      const zs: number[] = [];
      for (const dIso of dates) {
        const dA = ctx.dayMap.get(dIso);
        const dB = ctx.dayMap.get(shiftDateIso(dIso, lagDays));
        const va = extractRuleMetricValue(dA, mA);
        const vb = extractRuleMetricValue(dB, mB);
        const vz = extractRuleMetricValue(dA, mZ);
        if (va != null && vb != null && vz != null && Number.isFinite(va) && Number.isFinite(vb) && Number.isFinite(vz)) {
          xs.push(va);
          ys.push(vb);
          zs.push(vz);
        }
      }
      const rawRho = spearmanRho(xs, ys);
      const partialRho = partialSpearmanRho(xs, ys, zs);
      const summary =
        partialRho != null
          ? `${mA} → ${mB} (+${lagDays}d | control=${mZ}): rho bruto ${rawRho}, rho parcial ${partialRho} (n=${xs.length}).`
          : `Muestra o varianza insuficiente para correlación parcial entre ${mA} y ${mB} (n=${xs.length}).`;
      const evidenceIds: string[] = [];
      if (partialRho != null) {
        const eid = registerEvidence({
          id: `tool:pcorr:${toolSeq}`,
          kind: 'partial_correlation',
          domain: 'investigacion',
          title: `Correlación parcial ${mA} → ${mB} | ${mZ}`,
          summary,
          metrics: { rawRho, partialRho, lagDays, controlMetric: mZ },
          n: xs.length,
          confidence: xs.length >= 25 ? 'alta' : 'media',
        });
        evidenceIds.push(eid);
      }
      return {
        summary,
        data: { evidenceId: evidenceIds[0] ?? null, n: xs.length, rawRho, partialRho, lagDays },
        evidenceIds,
      };
    }

    if (toolName === 'inspect_interaction_matrix') {
      const matrixId = typeof rawArgs.matrixId === 'string' ? rawArgs.matrixId.trim() : '';
      const all = ctx.analytics.v2?.interactionMatrices ?? [];
      const filtered = matrixId ? all.filter((m) => m.id === matrixId) : all;
      const evidenceIds = filtered
        .map((m) => `mat2x2:${m.id}`)
        .filter((id) => ctx.sessionEvidence.has(id));
      return {
        summary:
          filtered.length > 0
            ? filtered.map((m) => `${m.title}: ${m.interpretation}`).join(' | ')
            : 'No hay suficientes datos en las 4 celdas para matrices 2x2 en esta ventana.',
        data: { matrices: filtered, evidenceIds },
        evidenceIds,
      };
    }

    if (toolName === 'inspect_exercise_deep') {
      const needle = typeof rawArgs.exerciseName === 'string' ? rawArgs.exerciseName.trim().toLowerCase() : '';
      if (!needle) {
        return {
          summary: 'Falta especificar exerciseName.',
          data: { error: 'exerciseName obligatorio', matches: [], evidenceIds: [] },
          evidenceIds: [],
        };
      }
      const limit = toBoundedInt(rawArgs.limitSessions, 6, 1, 12);
      const matches: Array<{
        dateIso: string;
        workoutName: string;
        notes: string | null;
        exerciseName: string;
        bestE1RmKg: number | null;
        repDropPct: number | null;
        medianCycleSec: number | null;
        sets: Array<{
          setType: string;
          loadMode: string;
          loadLabel: string | null;
          weightKg: number;
          reps: number;
          rir: number | null;
          isPr: boolean;
        }>;
      }> = [];

      const sortedW = [...ctx.workouts]
        .filter((w) => w.dateIso <= ctx.rangeEnd)
        .sort((a, b) => b.dateIso.localeCompare(a.dateIso) || b.id - a.id);

      // Resolver un único exerciseId coherente (prioriza coincidencia exacta y mayor historial)
      const matchedStats = new Map<
        number,
        { exact: boolean; setsCount: number; latestDateIso: string }
      >();
      for (const w of sortedW) {
        for (const s of w.sets) {
          if (!s.isCompleted || s.setType === 'warmup') continue;
          const lower = s.exerciseName.toLowerCase();
          if (!lower.includes(needle)) continue;
          const cur = matchedStats.get(s.exerciseId) ?? {
            exact: lower === needle,
            setsCount: 0,
            latestDateIso: w.dateIso,
          };
          if (lower === needle) cur.exact = true;
          cur.setsCount += 1;
          if (w.dateIso > cur.latestDateIso) cur.latestDateIso = w.dateIso;
          matchedStats.set(s.exerciseId, cur);
        }
      }
      const targetExerciseId =
        [...matchedStats.entries()].sort(
          (a, b) =>
            Number(b[1].exact) - Number(a[1].exact) ||
            b[1].latestDateIso.localeCompare(a[1].latestDateIso) ||
            b[1].setsCount - a[1].setsCount
        )[0]?.[0] ?? null;

      for (const w of sortedW) {
        if (targetExerciseId === null) break;
        const exSets = w.sets.filter(
          (s) =>
            s.isCompleted &&
            s.setType !== 'warmup' &&
            s.exerciseId === targetExerciseId
        );
        if (exSets.length === 0) continue;
        let bestE1Rm: number | null = null;
        for (const s of exSets) {
          if (s.loadMode === 'weight' && s.weightKg > 0 && s.reps > 0) {
            const e1rm = round1(computeEstimated1Rm(s.weightKg, s.reps));
            if (bestE1Rm === null || e1rm > bestE1Rm) bestE1Rm = e1rm;
          }
        }
        const fatigue = computeIntraSetFatigue(exSets);
        const completedTimestamps = exSets
          .map((s) => s.completedAt)
          .filter((t): t is number => typeof t === 'number' && Number.isFinite(t) && t > 0)
          .sort((a, b) => a - b);
        const cycleDeltas: number[] = [];
        for (let i = 1; i < completedTimestamps.length; i += 1) {
          const delta = completedTimestamps[i]! - completedTimestamps[i - 1]!;
          if (delta > 0 && delta <= 1800) {
            cycleDeltas.push(delta);
          }
        }
        const medianCycleSec = cycleDeltas.length > 0 ? Math.round(median(cycleDeltas)!) : null;
        matches.push({
          dateIso: w.dateIso,
          workoutName: sanitizeUntrustedPromptText(w.name, 140) ?? w.name,
          notes: sanitizeUntrustedPromptText(w.notes, 500),
          exerciseName:
            sanitizeUntrustedPromptText(exSets[0]!.exerciseName, 140) ?? exSets[0]!.exerciseName,
          bestE1RmKg: bestE1Rm,
          repDropPct: fatigue.repDropPct,
          medianCycleSec,
          sets: exSets.map((s) => ({
            setType: s.setType,
            loadMode: s.loadMode,
            loadLabel: s.loadLabel ?? null,
            weightKg: s.weightKg,
            reps: s.reps,
            rir: s.rir,
            isPr: s.isPr,
          })),
        });
        if (matches.length >= limit) break;
      }

      const evidenceIds: string[] = [];
      let summary = `Sin sesiones registradas para "${needle}".`;
      if (matches.length > 0) {
        const latest = matches[0]!;
        const oldest = matches[matches.length - 1]!;
        summary = `${latest.exerciseName} (${matches.length} sesiones): más reciente ${latest.dateIso} e1RM=${latest.bestE1RmKg ?? '—'} kg, caída intra-sesión=${latest.repDropPct ?? '—'}%.`;
        const eid = registerEvidence({
          id: `tool:ex:${toolSeq}`,
          kind: 'exercise',
          domain: 'entrenamiento',
          title: `Detalle ${latest.exerciseName}`,
          summary,
          metrics: {
            sessionsCount: matches.length,
            latestE1RmKg: latest.bestE1RmKg,
            oldestE1RmKg: oldest.bestE1RmKg,
            latestRepDropPct: latest.repDropPct,
          },
          unit: 'kg',
          n: matches.length,
          confidence: matches.length >= 3 ? 'alta' : 'media',
          dateIso: latest.dateIso,
        });
        evidenceIds.push(eid);
      }
      return { summary, data: { matches, evidenceIds }, evidenceIds };
    }

    if (toolName === 'inspect_muscle_volume_recovery') {
      const rawMg = typeof rawArgs.muscleGroup === 'string' ? rawArgs.muscleGroup.trim() : '';
      const mg =
        rawMg && (STRENGTH_MUSCLE_GROUPS as readonly string[]).includes(rawMg)
          ? (rawMg as MuscleGroup)
          : undefined;
      const curves = ctx.analytics.v2?.muscleVolumeCurves ?? [];
      const filtered = mg ? curves.filter((c) => c.muscleGroup === mg) : curves;

      const sortedW = [...ctx.workouts]
        .filter((w) => w.dateIso <= ctx.rangeEnd)
        .sort((a, b) => b.dateIso.localeCompare(a.dateIso));

      const lastStimulusByMuscle: Record<string, { lastDateIso: string; daysAgo: number }> = {};
      for (const c of filtered) {
        for (const w of sortedW) {
          const hit =
            w.sets.some(
              (s) =>
                s.isCompleted &&
                s.setType !== 'warmup' &&
                (s.muscleGroup === c.muscleGroup ||
                  (s.secondaryMuscles ?? []).includes(c.muscleGroup))
            ) ||
            (w.activityKind === 'indoor_climbing' &&
              (c.muscleGroup === 'back' ||
                c.muscleGroup === 'biceps' ||
                c.muscleGroup === 'forearms'));
          if (hit) {
            lastStimulusByMuscle[c.muscleGroup] = {
              lastDateIso: w.dateIso,
              daysAgo: Math.max(0, daysBetweenInclusive(w.dateIso, ctx.rangeEnd) - 1),
            };
            break;
          }
        }
      }

      const eid = registerEvidence({
        id: `tool:muscle:${toolSeq}`,
        kind: 'muscle_volume',
        domain: 'entrenamiento',
        title: mg ? `Volumen y recuperación de ${mg}` : 'Volumen y recuperación muscular',
        summary: filtered.map((c) => `${c.label}: ${c.currentWeeklySets} ser/sem (${c.status})`).join(' · ') || 'Sin datos de volumen muscular.',
        metrics: { musclesCount: filtered.length },
        confidence: filtered.length > 0 ? 'alta' : 'baja',
      });

      const evidenceIds = [
        eid,
        ...filtered.map((c) => `mrv:${c.muscleGroup}`).filter((id) => ctx.sessionEvidence.has(id)),
      ];
      const audit = ctx.analytics.presets.strengthVolume.subgroupAudit;
      const neglectedSubgroups =
        !mg && audit
          ? audit.subgroups
              .filter(
                (s) =>
                  s.auditedInPreset !== false &&
                  s.status !== 'covered' &&
                  s.status !== 'synergy_covered'
              )
              .sort((a, b) => b.priorityScore - a.priorityScore)
              .slice(0, 8)
              .map((s) => ({
                subgroup: s.subgroup,
                label: s.label,
                status: s.status,
                executedEffectiveWeeklySets: s.executedEffectiveWeeklySets,
                mevWeeklySets: s.mevWeeklySets,
                isPriorityAntagonist: s.isPriorityAntagonist,
              }))
          : undefined;
      return {
        summary:
          filtered.map((c) => `${c.label}: ${c.currentWeeklySets} ser/sem (${c.status})`).join(' | ') ||
          'Sin curvas de volumen muscular disponibles.',
        data: {
          curves: filtered,
          lastStimulusByMuscle,
          ...(neglectedSubgroups ? { neglectedSubgroups } : {}),
          evidenceIds,
        },
        evidenceIds,
      };
    }

    if (toolName === 'inspect_day_timeline') {
      const rawDate = typeof rawArgs.dateIso === 'string' ? rawArgs.dateIso.trim().slice(0, 10) : '';
      const centerIso = isValidIsoCalendarDate(rawDate) ? rawDate : ctx.rangeEnd;
      const radius = toBoundedInt(rawArgs.radiusDays, 2, 1, 3);
      const days: Array<Record<string, unknown>> = [];
      const evidenceIds: string[] = [];

      for (let offset = -radius; offset <= radius; offset += 1) {
        const dIso = shiftDateIso(centerIso, offset);
        const daily = dailyByDate.get(dIso);
        const body = bodyByDate.get(dIso);
        const dayWorkouts = ctx.workouts
          .filter((w) => w.dateIso === dIso)
          .map((w) => {
            const routes = w.climbingRoutes ?? [];
            const completedRoutes = routes.filter((r) => r.isCompleted);
            const bestRoute =
              completedRoutes.length > 0
                ? completedRoutes.reduce((best, cur) => (cur.gradeScore >= best.gradeScore ? cur : best))
                : routes[0] ?? null;
            return {
              name: sanitizeUntrustedPromptText(w.name, 140) ?? w.name,
              activityKind:
                routes.length > 0
                  ? 'indoor_climbing'
                  : (w.activityKind ??
                      classifyWorkoutActivity(w.source ?? 'manual', w.exerciseType ?? null, w.name)),
              durationMinutes: w.durationMinutes,
              preWorkout: w.preWorkout,
              avgHrBpm: w.avgHrBpm,
              maxHrBpm: w.maxHrBpm ?? null,
              distanceKm:
                w.distanceMeters != null && w.distanceMeters > 0
                  ? round2(w.distanceMeters / 1000)
                  : null,
              paceSecPerKm: w.paceSecPerKm ?? null,
              elevationGainMeters: w.elevationGainMeters ?? null,
              steps: w.steps ?? null,
              activeZoneMinutes: w.activeZoneMinutes ?? null,
              hasGps: Boolean(w.hasGps),
              routePlaceLabel: sanitizeUntrustedPromptText(w.routePlaceLabel, 100),
              hrZones: w.hrZones ?? null,
              notes: sanitizeUntrustedPromptText(w.notes, 500),
              effectiveSets: w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup').length,
              ...(routes.length > 0
                ? {
                    climbingCompletedRoutes: completedRoutes.length,
                    climbingTotalRoutes: routes.length,
                    bestClimbingGrade: bestRoute ? bestRoute.shortBadge : null,
                    climbingRoutes: routes.slice(0, 10).map((r) => r.displayLabel),
                  }
                : {}),
            };
          });

        const fv = ctx.dayMap.get(dIso);
        days.push({
          dateIso: dIso,
          sleepMinutes: daily?.sleepMinutes ?? null,
          sleepDeepMinutes: daily?.sleepDeepMinutes ?? null,
          sleepStartAt: daily?.sleepStartAt ?? null,
          hrvMs: daily?.hrvMs ?? null,
          restingHrBpm: daily?.restingHrBpm ?? null,
          steps: daily?.steps ?? null,
          activeMinutes: daily?.activeMinutes ?? null,
          weightKg: body?.weightKg ?? null,
          waistCm: body?.waistCm ?? null,
          bodyNotes: sanitizeUntrustedPromptText(body?.notes, 500),
          checkin: fv?.hasCheckin
            ? {
                energyScore: fv.perceivedEnergy,
                stressScore: fv.perceivedStress,
                tags: fv.tags,
                discomforts: fv.discomforts,
              }
            : null,
          workouts: dayWorkouts,
        });

        const dayEid = `day:${dIso}`;
        if (!ctx.sessionEvidence.has(dayEid)) {
          registerEvidence({
            id: dayEid,
            kind: 'day',
            domain: 'diario',
            title: `Registro del ${dIso}`,
            summary: [
              daily?.hrvMs != null ? `HRV ${daily.hrvMs} ms` : null,
              daily?.restingHrBpm != null ? `FC rep ${daily.restingHrBpm} ppm` : null,
              daily?.sleepMinutes != null ? `Sueño ${daily.sleepMinutes} min` : null,
              dayWorkouts.length > 0 ? `Entreno: ${dayWorkouts.map((w) => w.name).join(', ')}` : null,
            ]
              .filter(Boolean)
              .join(' · ') || 'Sin datos destacados',
            metrics: {
              hrvMs: daily?.hrvMs ?? null,
              restingHrBpm: daily?.restingHrBpm ?? null,
              sleepMinutes: daily?.sleepMinutes ?? null,
              steps: daily?.steps ?? null,
            },
            confidence: daily ? 'alta' : 'baja',
            dateIso: dIso,
          });
        }
        evidenceIds.push(dayEid);
      }

      return {
        summary: `Ventana ${shiftDateIso(centerIso, -radius)} → ${shiftDateIso(centerIso, radius)} (${days.length} días).`,
        data: { days, evidenceIds },
        evidenceIds,
      };
    }

    if (toolName === 'search_similar_episodes') {
      const query = typeof rawArgs.query === 'string' ? rawArgs.query.trim() : '';
      const limit = toBoundedInt(rawArgs.limit, 3, 1, 5);
      const hits = await ctx.memory.searchSimilar(query, { limit, maxDateIso: ctx.rangeEnd });
      const evidenceIds: string[] = [];
      for (const h of hits) {
        const cleanTitle = sanitizeUntrustedPromptText(h.title, 160) ?? h.title;
        const cleanText = sanitizeUntrustedPromptText(h.contentText, 500) ?? '';
        const eid = registerEvidence({
          id: `mem:${h.docKey}`,
          kind: 'day',
          domain: 'memoria',
          title: cleanTitle,
          summary: cleanText,
          metrics: { score: h.score },
          confidence: h.score >= 0.7 ? 'alta' : 'media',
          dateIso: h.dateIso,
        });
        evidenceIds.push(eid);
      }
      const cleanHits = hits.map((h) => ({
        ...h,
        title: sanitizeUntrustedPromptText(h.title, 160) ?? h.title,
        contentText: sanitizeUntrustedPromptText(h.contentText, 500) ?? '',
      }));
      return {
        summary:
          cleanHits.length > 0
            ? cleanHits.map((h) => `[${h.dateIso}] ${h.contentText} (sim ${h.score})`).join(' | ')
            : 'No se encontraron episodios históricos similares.',
        data: { hits: cleanHits, evidenceIds },
        evidenceIds,
      };
    }

    if (toolName === 'test_hypothesis_rule') {
      const parsed = coachHypothesisRuleSchema.safeParse(rawArgs.rule);
      if (!parsed.success) {
        return {
          summary: `Regla inválida: ${parsed.error.message}`,
          data: { error: parsed.error.message },
          evidenceIds: [],
        };
      }
      const ev = evaluateHypothesisRule({
        rule: parsed.data,
        dayMap: ctx.dayMap,
        goals: ctx.goals,
        rangeEnd: ctx.rangeEnd,
        windowDays: 120,
      });
      const eid = registerEvidence({
        id: `tool:hyp:${toolSeq}`,
        kind: 'partial_correlation',
        domain: 'hipotesis',
        title: `Test regla ${parsed.data.condition.metric} → ${parsed.data.outcome.metric}`,
        summary: `${ev.verdict}: ${ev.summary}`,
        metrics: {
          verdict: ev.verdict,
          nA: ev.nA,
          nB: ev.nB,
          cliffsDelta: ev.cliffsDelta,
          delta: ev.delta,
        },
        n: ev.nA + ev.nB,
        confidence: ev.verdict === 'confirmed' ? 'alta' : 'media',
      });
      return {
        summary: `Veredicto=${ev.verdict}. ${ev.summary}`,
        data: { evaluation: ev, evidenceId: eid },
        evidenceIds: [eid],
      };
    }
  return null;
}
