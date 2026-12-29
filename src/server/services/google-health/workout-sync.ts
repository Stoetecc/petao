import { round1, round2 } from '../../../shared/math.js';
import { formatDateIsoInTz } from '../../utils/time.js';
import { shouldStoreExternalWorkout } from '../../utils/workout-filter.js';
import type { UpsertExternalWorkoutInput } from '../fitness.js';
import type { GoogleHealthApiClient } from './client.js';
import {
  extractDateIsoFromCivil,
  extractExerciseExtendedFields,
  extractNumericValue,
  parseProtobufDurationSeconds,
  parseTimestampIso,
  resolveExerciseName,
} from './parsers.js';

export async function syncWorkoutsStep(ctx: {
  apiClient: GoogleHealthApiClient;
  accessToken: string;
  startIso: string;
  todayIso: string;
  timeZone: string;
  warnings: string[];
  updateSyncProgress: (step: number, total: number, message: string) => boolean;
  stepIdx: number;
  totalStepsCount: number;
}): Promise<{
  aborted: boolean;
  exercisesToUpsert: UpsertExternalWorkoutInput[];
  filteredExternalIds: string[];
}> {
  const { apiClient, accessToken, startIso, todayIso, warnings, totalStepsCount } = ctx;
  let stepIdx = ctx.stepIdx;
  const exercisesToUpsert: UpsertExternalWorkoutInput[] = [];
  const filteredExternalIds: string[] = [];
  stepIdx += 1;
      if (
        !ctx.updateSyncProgress(
          stepIdx,
          totalStepsCount,
          'Sincronizando sesiones de ejercicio...'
        )
      ) {
        return { aborted: true, exercisesToUpsert, filteredExternalIds };
      }
      try {
        const exercisePoints = await apiClient.fetchReconciledPoints(
          accessToken,
          'exercise',
          `exercise.interval.civil_start_time >= "${startIso}"`,
          25
        );
        for (const rawPt of exercisePoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const ex = (dp.exercise ?? dp) as Record<string, unknown>;
          const interval = (ex.interval ?? dp.interval ?? {}) as Record<string, unknown>;
          const startParsed = parseTimestampIso(interval.startTime, ctx.timeZone);
          const endParsed = parseTimestampIso(interval.endTime, ctx.timeZone);
          const dateIso =
            extractDateIsoFromCivil(interval.civilStartTime) ?? startParsed?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;

          const startedAt = startParsed
            ? Math.floor(startParsed.ms / 1000)
            : Math.floor(Date.parse(`${dateIso}T12:00:00Z`) / 1000);
          const finishedAt = endParsed ? Math.floor(endParsed.ms / 1000) : null;

          const activeSec = parseProtobufDurationSeconds(ex.activeDuration);
          const intervalSec =
            startParsed && endParsed && endParsed.ms > startParsed.ms
              ? (endParsed.ms - startParsed.ms) / 1000
              : null;
          const effectiveSec = activeSec != null && activeSec > 0 ? activeSec : (intervalSec ?? 0);
          const durationMinutes = effectiveSec > 0 ? Math.max(1, Math.round(effectiveSec / 60)) : 0;

          const exerciseType =
            typeof ex.exerciseType === 'string' && ex.exerciseType.trim()
              ? ex.exerciseType.trim()
              : null;
          const displayName =
            typeof ex.displayName === 'string' && ex.displayName.trim()
              ? ex.displayName.trim().slice(0, 140)
              : null;
          const name = resolveExerciseName(exerciseType, displayName).slice(0, 140);

          const rawExternalId =
            (typeof rawPt.dataPointName === 'string' && rawPt.dataPointName.trim()) ||
            (typeof dp.name === 'string' && dp.name.trim()) ||
            `${interval.startTime ?? dateIso}_${exerciseType ?? 'EXERCISE'}`;

          const metrics = (ex.metricsSummary ?? {}) as Record<string, unknown>;
          const caloriesKcal =
            metrics.caloriesKcal !== undefined && metrics.caloriesKcal !== null
              ? Math.round(Number(metrics.caloriesKcal))
              : null;
          const avgHrBpm =
            metrics.averageHeartRateBeatsPerMinute !== undefined &&
            metrics.averageHeartRateBeatsPerMinute !== null
              ? Math.round(Number(metrics.averageHeartRateBeatsPerMinute))
              : null;
          const distanceMeters =
            metrics.distanceMillimeters !== undefined && metrics.distanceMillimeters !== null
              ? round1(Number(metrics.distanceMillimeters) / 1000)
              : null;
          const paceFromApi =
            metrics.averagePaceSecondsPerMeter !== undefined &&
            metrics.averagePaceSecondsPerMeter !== null &&
            Number(metrics.averagePaceSecondsPerMeter) > 0
              ? Math.round(Number(metrics.averagePaceSecondsPerMeter) * 1000)
              : null;
          const paceSecPerKm =
            paceFromApi ??
            (distanceMeters != null && distanceMeters >= 100 && effectiveSec > 0
              ? Math.round(effectiveSec / (distanceMeters / 1000))
              : null);
          const elevationGainMeters =
            metrics.elevationGainMillimeters !== undefined &&
            metrics.elevationGainMillimeters !== null
              ? round1(Number(metrics.elevationGainMillimeters) / 1000)
              : null;
          const steps =
            metrics.steps !== undefined && metrics.steps !== null
              ? Math.round(Number(metrics.steps))
              : null;
          const activeZoneMinutes =
            metrics.activeZoneMinutes !== undefined && metrics.activeZoneMinutes !== null
              ? Math.round(Number(metrics.activeZoneMinutes))
              : null;
          const notes =
            typeof ex.notes === 'string' && ex.notes.trim() ? ex.notes.trim().slice(0, 2000) : null;
          const extended = extractExerciseExtendedFields(dp, ex);

          const exInput: UpsertExternalWorkoutInput = {
            source: 'google_health',
            externalId: rawExternalId,
            name,
            exerciseType,
            dateIso,
            startedAt,
            finishedAt,
            durationMinutes,
            notes,
            caloriesKcal: caloriesKcal != null && Number.isFinite(caloriesKcal) ? caloriesKcal : null,
            avgHrBpm: avgHrBpm != null && Number.isFinite(avgHrBpm) ? avgHrBpm : null,
            distanceMeters:
              distanceMeters != null && Number.isFinite(distanceMeters) ? distanceMeters : null,
            paceSecPerKm: paceSecPerKm != null && Number.isFinite(paceSecPerKm) ? paceSecPerKm : null,
            elevationGainMeters:
              elevationGainMeters != null && Number.isFinite(elevationGainMeters)
                ? elevationGainMeters
                : null,
            steps: steps != null && Number.isFinite(steps) ? steps : null,
            activeZoneMinutes:
              activeZoneMinutes != null && Number.isFinite(activeZoneMinutes)
                ? activeZoneMinutes
                : null,
            hasGps: extended.hasGps,
            deviceName: extended.deviceName,
            hrZoneLightSec: extended.hrZoneLightSec,
            hrZoneModerateSec: extended.hrZoneModerateSec,
            hrZoneVigorousSec: extended.hrZoneVigorousSec,
            hrZonePeakSec: extended.hrZonePeakSec,
          };

          if (!shouldStoreExternalWorkout(exInput)) {
            filteredExternalIds.push(rawExternalId);
            continue;
          }

          exercisesToUpsert.push(exInput);
        }
      } catch (err) {
        if (apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`sesiones de ejercicio: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

  return { aborted: false, exercisesToUpsert, filteredExternalIds };
}
