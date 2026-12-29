import { formatDateIsoInTz, parseLocalDateTimeIsoToUnixInTz } from '../../utils/time.js';
import type { GoogleHealthApiClient } from './client.js';
import {
  extractDateIsoFromCivil,
  extractLocalDateTimeIso,
  parseProtobufDurationSeconds,
  parseTimestampIso,
} from './parsers.js';
import type { DailyAccumulator } from './daily-logs-store.js';

export async function syncSleepStep(ctx: {
  apiClient: GoogleHealthApiClient;
  accessToken: string;
  startIso: string;
  todayIso: string;
  timeZone: string;
  ensureDay: (dateIso: string) => DailyAccumulator;
  warnings: string[];
  updateSyncProgress: (step: number, total: number, message: string) => boolean;
  stepIdx: number;
  totalStepsCount: number;
}): Promise<{ aborted: boolean }> {
  const { apiClient, accessToken, startIso, todayIso, ensureDay, warnings, totalStepsCount } = ctx;
  const stepIdx = ctx.stepIdx;
      if (!ctx.updateSyncProgress(stepIdx, totalStepsCount, 'Sincronizando sueño...')) {
        return { aborted: true };
      }
      try {
        const sleepSessions = await apiClient.fetchReconciledPoints(
          accessToken,
          'sleep',
          `sleep.interval.civil_end_time >= "${startIso}"`,
          25
        );
        const mainSleepDurationByDate = new Map<string, number>();
        const sleepSessionsByDate = new Map<
          string,
          Array<{
            startIsoLocal: string | null;
            endIsoLocal: string;
            startUnix: number | null;
            endUnix: number | null;
            asleep: number;
            durationMs: number;
          }>
        >();
        for (const rawPt of sleepSessions) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const sleepObj = (dp.sleep ?? dp) as Record<string, unknown>;
          const interval = (sleepObj.interval ?? dp.interval ?? {}) as Record<string, unknown>;
          const endParsed = parseTimestampIso(interval.endTime, ctx.timeZone);
          const startParsed = parseTimestampIso(interval.startTime, ctx.timeZone);
          const dateIso =
            extractDateIsoFromCivil(interval.civilEndTime) ??
            endParsed?.dateIso ??
            startParsed?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;

          let deep = 0;
          let rem = 0;
          let light = 0;
          let awake = 0;
          let asleep = 0;

          const summary = sleepObj.summary as Record<string, unknown> | undefined;
          const stagesSummary = Array.isArray(summary?.stagesSummary)
            ? (summary!.stagesSummary as Array<Record<string, unknown>>)
            : [];
          const stages = Array.isArray(sleepObj.stages)
            ? (sleepObj.stages as Array<Record<string, unknown>>)
            : [];

          if (stagesSummary.length > 0) {
            for (const ss of stagesSummary) {
              const mins = Number(ss.minutes ?? 0);
              if (!Number.isFinite(mins) || mins <= 0) continue;
              const kind = String(ss.type ?? ss.stage ?? '').toUpperCase();
              if (kind.includes('DEEP')) {
                deep += mins;
                asleep += mins;
              } else if (kind.includes('REM')) {
                rem += mins;
                asleep += mins;
              } else if (kind.includes('AWAKE') || kind.includes('WAKE')) {
                awake += mins;
              } else if (kind.includes('LIGHT') || kind.includes('SLEEPING') || kind.includes('ASLEEP')) {
                light += mins;
                asleep += mins;
              } else {
                // OUT_OF_BED, RESTLESS, UNKNOWN, UNSPECIFIED no suman sueño efectivo
              }
            }
            const summaryAsleep = Number(summary?.minutesAsleep ?? 0);
            if (Number.isFinite(summaryAsleep) && summaryAsleep > 0) {
              asleep = summaryAsleep;
            }
            const summaryAwake = Number(summary?.minutesAwake ?? 0);
            if (Number.isFinite(summaryAwake) && summaryAwake > 0 && awake === 0) {
              awake = summaryAwake;
            }
          } else if (summary && Number(summary.minutesAsleep ?? 0) > 0) {
            asleep = Number(summary.minutesAsleep);
            const summaryAwake = Number(summary.minutesAwake ?? 0);
            if (Number.isFinite(summaryAwake) && summaryAwake > 0) awake = summaryAwake;
          } else if (stages.length > 0) {
            for (const st of stages) {
              const sStart = parseTimestampIso(st.startTime, ctx.timeZone);
              const sEnd = parseTimestampIso(st.endTime, ctx.timeZone);
              if (!sStart || !sEnd || sEnd.ms <= sStart.ms) continue;
              const mins = (sEnd.ms - sStart.ms) / 60_000;
              const kind = String(st.type ?? st.stage ?? '').toUpperCase();
              if (kind.includes('DEEP')) {
                deep += mins;
                asleep += mins;
              } else if (kind.includes('REM')) {
                rem += mins;
                asleep += mins;
              } else if (kind.includes('AWAKE') || kind.includes('WAKE')) {
                awake += mins;
              } else if (kind.includes('LIGHT') || kind.includes('SLEEPING') || kind.includes('ASLEEP')) {
                light += mins;
                asleep += mins;
              } else {
                // OUT_OF_BED, RESTLESS, UNKNOWN, UNSPECIFIED no suman sueño efectivo
              }
            }
          } else if (startParsed && endParsed && endParsed.ms > startParsed.ms) {
            asleep = (endParsed.ms - startParsed.ms) / 60_000;
          }

          if (asleep > 0 || awake > 0) {
            const acc = ensureDay(dateIso);
            acc.sleepMinutes = (acc.sleepMinutes ?? 0) + Math.round(asleep);
            if (deep > 0) acc.sleepDeepMinutes = (acc.sleepDeepMinutes ?? 0) + Math.round(deep);
            if (rem > 0) acc.sleepRemMinutes = (acc.sleepRemMinutes ?? 0) + Math.round(rem);
            if (light > 0) acc.sleepLightMinutes = (acc.sleepLightMinutes ?? 0) + Math.round(light);
            if (awake > 0) acc.sleepAwakeMinutes = (acc.sleepAwakeMinutes ?? 0) + Math.round(awake);
            acc.sleepSessions = (acc.sleepSessions ?? 0) + 1;

            const sessionDurationMs =
              startParsed && endParsed && endParsed.ms > startParsed.ms
                ? endParsed.ms - startParsed.ms
                : (asleep + awake) * 60_000;
            const startIsoLocal = extractLocalDateTimeIso(
              startParsed,
              interval.civilStartTime,
              ctx.timeZone
            );
            const endIsoLocal = extractLocalDateTimeIso(
              endParsed,
              interval.civilEndTime,
              ctx.timeZone
            );
            if (
              startIsoLocal &&
              endIsoLocal &&
              sessionDurationMs > (mainSleepDurationByDate.get(dateIso) ?? -1)
            ) {
              mainSleepDurationByDate.set(dateIso, sessionDurationMs);
              acc.sleepStartAt = startIsoLocal;
              acc.sleepEndAt = endIsoLocal;
            }
            if (endIsoLocal) {
              const list = sleepSessionsByDate.get(dateIso) ?? [];
              list.push({
                startIsoLocal,
                endIsoLocal,
                startUnix: startParsed
                  ? Math.floor(startParsed.ms / 1000)
                  : startIsoLocal
                    ? parseLocalDateTimeIsoToUnixInTz(startIsoLocal, ctx.timeZone)
                    : null,
                endUnix: endParsed
                  ? Math.floor(endParsed.ms / 1000)
                  : parseLocalDateTimeIsoToUnixInTz(endIsoLocal, ctx.timeZone),
                asleep,
                durationMs: sessionDurationMs,
              });
              sleepSessionsByDate.set(dateIso, list);
            }
          }
        }
        for (const [dateIso, sessions] of sleepSessionsByDate) {
          const acc = ensureDay(dateIso);
          if (!acc.sleepEndAt) continue;
          let currentEndIso = acc.sleepEndAt;
          let currentEndUnix = parseLocalDateTimeIsoToUnixInTz(currentEndIso, ctx.timeZone);
          if (currentEndUnix == null) continue;

          // Solo ampliar `sleepEndAt` con sesiones matinales (04:00..14:00) que continúen
          // la noche principal (inicio <= 3h tras el fin previo), ignorando siestas independientes.
          const sorted = sessions
            .filter((s) => {
              if (s.asleep < 15) return false;
              const endHhmm = s.endIsoLocal.match(/T(\d{2}:\d{2})/)?.[1];
              return Boolean(endHhmm && endHhmm >= '04:00' && endHhmm <= '14:00');
            })
            .sort((a, b) => a.endIsoLocal.localeCompare(b.endIsoLocal));

          for (const s of sorted) {
            if (s.endIsoLocal <= currentEndIso) continue;
            if (s.startUnix != null && s.startUnix - currentEndUnix <= 3 * 3600) {
              currentEndIso = s.endIsoLocal;
              if (s.endUnix != null && s.endUnix > currentEndUnix) {
                currentEndUnix = s.endUnix;
              }
            }
          }
          acc.sleepEndAt = currentEndIso;
        }
      } catch (err) {
        if (apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`sueño: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }
  return { aborted: false };
}
