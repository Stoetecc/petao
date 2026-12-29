import { round1, round2 } from '../../../shared/math.js';
import { shiftDateIso } from '../../utils/time.js';
import type { GoogleHealthApiClient } from './client.js';
import { extractDateIsoFromCivil, extractNumericValue, extractSkinTempDeviationC, parseTimestampIso } from './parsers.js';
import type { DailyAccumulator } from './daily-logs-store.js';

export interface BiometricsSyncContext {
  apiClient: GoogleHealthApiClient;
  accessToken: string;
  startIso: string;
  todayIso: string;
  timeZone: string;
  endExclusiveIso: string;
  isLongRange: boolean;
  ensureDay: (dateIso: string) => DailyAccumulator;
  warnings: string[];
  updateSyncProgress: (step: number, total: number, message: string) => boolean;
  totalStepsCount: number;
}

export async function syncBiometricsSteps(
  ctx: BiometricsSyncContext,
  initialStepIdx: number
): Promise<{
  stepIdx: number;
  aborted: boolean;
  rollupStartIso: string;
  weightsToUpsert: Array<{
    dateIso: string;
    measuredAtMs: number;
    weightKg: number;
    bodyFatPct?: number | null;
    muscleMassKg?: number | null;
  }>;
}> {
  let stepIdx = initialStepIdx;
  let rollupStartIso = ctx.startIso;
  const { apiClient, accessToken, startIso, todayIso, endExclusiveIso, isLongRange, ensureDay, warnings, totalStepsCount } = ctx;
  const weightsToUpsert: Array<{
    dateIso: string;
    measuredAtMs: number;
    weightKg: number;
    bodyFatPct?: number | null;
    muscleMassKg?: number | null;
  }> = [];

  const rollupConfigs: Array<{
    dataType: string;
    label: string;
    maxWindowDays: number;
    assign: (acc: DailyAccumulator, val: number) => void;
  }> = [
    { dataType: 'steps', label: 'pasos', maxWindowDays: 90, assign: (acc, val) => { acc.steps = Math.round(val); } },
    { dataType: 'distance', label: 'distancia', maxWindowDays: 90, assign: (acc, val) => { acc.distanceMeters = round1(val); } },
    { dataType: 'active-energy-burned', label: 'calorías activas', maxWindowDays: 90, assign: (acc, val) => { acc.activeCaloriesKcal = Math.round(val); } },
    { dataType: 'total-calories', label: 'calorías totales', maxWindowDays: 14, assign: (acc, val) => { acc.totalCaloriesKcal = Math.round(val); } },
    { dataType: 'active-zone-minutes', label: 'minutos activos', maxWindowDays: 90, assign: (acc, val) => { acc.activeMinutes = Math.round(val); } },
  ];

      for (const cfg of rollupConfigs) {
        stepIdx += 1;
        if (!ctx.updateSyncProgress(stepIdx, totalStepsCount, `Sincronizando ${cfg.label}...`)) {
          return { stepIdx, aborted: true, rollupStartIso, weightsToUpsert };
        }
        try {
          const typeStartIso = cfg.dataType === 'steps' ? startIso : rollupStartIso;
          let points = await apiClient.fetchDailyRollUp(
            accessToken,
            cfg.dataType,
            typeStartIso,
            endExclusiveIso,
            cfg.maxWindowDays
          );
          if (cfg.dataType === 'active-zone-minutes' && points.length === 0) {
            points = await apiClient.fetchDailyRollUp(
              accessToken,
              'active-minutes',
              typeStartIso,
              endExclusiveIso,
              14
            );
          }
          for (const pt of points) {
            cfg.assign(ensureDay(pt.dateIso), pt.value);
          }
          if (cfg.dataType === 'steps' && isLongRange && points.length > 0) {
            let earliestStepDateIso: string | null = null;
            for (const pt of points) {
              if (pt.value >= 0 && (!earliestStepDateIso || pt.dateIso < earliestStepDateIso)) {
                earliestStepDateIso = pt.dateIso;
              }
            }
            if (earliestStepDateIso && earliestStepDateIso > startIso) {
              rollupStartIso = earliestStepDateIso;
            }
          }
        } catch (err) {
          if (apiClient.isPartialPermissionOrMissingError(err)) {
            warnings.push(`${cfg.label}: ${(err as Error).message}`);
          } else {
            throw err;
          }
        }
      }

      // 6. Daily Resting Heart Rate (:reconcile)
      stepIdx += 1;
      if (
        !ctx.updateSyncProgress(
          stepIdx,
          totalStepsCount,
          'Sincronizando frecuencia cardíaca en reposo...'
        )
      ) {
        return { stepIdx, aborted: true, rollupStartIso, weightsToUpsert };
      }
      try {
        const rhrPoints = await apiClient.fetchReconciledPoints(
          accessToken,
          'daily-resting-heart-rate',
          `daily_resting_heart_rate.date >= "${startIso}"`
        );
        for (const rawPt of rhrPoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const rhr = (dp.dailyRestingHeartRate ?? dp) as Record<string, unknown>;
          const dateIso =
            extractDateIsoFromCivil(rhr.date) ??
            extractDateIsoFromCivil((dp.interval as Record<string, unknown> | undefined)?.civilStartTime);
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;
          const bpm =
            rhr.beatsPerMinute !== undefined
              ? Number(rhr.beatsPerMinute)
              : extractNumericValue(rhr);
          if (bpm !== null && Number.isFinite(bpm) && bpm > 0) {
            ensureDay(dateIso).restingHrBpm = Math.round(bpm);
          }
        }
      } catch (err) {
        if (apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`frecuencia cardíaca en reposo: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

      // 7. Sleep (:reconcile, max pageSize=25)

  return { stepIdx, aborted: false, rollupStartIso, weightsToUpsert };
}

export async function syncSecondaryBiometricsSteps(
  ctx: BiometricsSyncContext,
  initialStepIdx: number
): Promise<{
  stepIdx: number;
  aborted: boolean;
  weightsToUpsert: Array<{
    dateIso: string;
    measuredAtMs: number;
    weightKg: number;
    bodyFatPct?: number | null;
    muscleMassKg?: number | null;
  }>;
}> {
  let stepIdx = initialStepIdx;
  const { apiClient, accessToken, startIso, todayIso, ensureDay, warnings, totalStepsCount } = ctx;
  const weightsToUpsert: Array<{
    dateIso: string;
    measuredAtMs: number;
    weightKg: number;
    bodyFatPct?: number | null;
    muscleMassKg?: number | null;
  }> = [];
      // 8. HRV (:reconcile, optional)
      stepIdx += 1;
      if (
        !ctx.updateSyncProgress(stepIdx, totalStepsCount, 'Sincronizando variabilidad (VFC)...')
      ) {
        return { stepIdx, aborted: true, weightsToUpsert };
      }
      try {
        const hrvPoints = await apiClient.fetchReconciledPoints(
          accessToken,
          'daily-heart-rate-variability',
          `daily_heart_rate_variability.date >= "${startIso}"`
        );
        for (const rawPt of hrvPoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const hrv = (dp.dailyHeartRateVariability ?? dp) as Record<string, unknown>;
          const interval = (dp.interval ?? {}) as Record<string, unknown>;
          const dateIso =
            extractDateIsoFromCivil(hrv.date) ??
            extractDateIsoFromCivil(interval.civilStartTime) ??
            parseTimestampIso(interval.startTime, ctx.timeZone)?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;
          const val =
            hrv.averageHeartRateVariabilityMilliseconds !== undefined
              ? Number(hrv.averageHeartRateVariabilityMilliseconds)
              : hrv.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds !== undefined
                ? Number(hrv.deepSleepRootMeanSquareOfSuccessiveDifferencesMilliseconds)
                : extractNumericValue(dp.value ?? hrv);
          if (val !== null && Number.isFinite(val) && val > 0) {
            ensureDay(dateIso).hrvMs = round1(val);
          }
        }
      } catch (err) {
        if (apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`VFC: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

      // 8b-8d. Métricas extra nocturnas (:reconcile, opcionales)
      const extraDailyMetrics: Array<{
        progressLabel: string;
        warningLabel: string;
        dataType: string;
        filterField: string;
        payloadKey: string;
        parseValue: (obj: Record<string, unknown>, dp: Record<string, unknown>) => number | null;
        assign: (acc: DailyAccumulator, val: number) => void;
      }> = [
        {
          progressLabel: 'Sincronizando SpO₂...',
          warningLabel: 'SpO₂',
          dataType: 'daily-oxygen-saturation',
          filterField: 'daily_oxygen_saturation.date',
          payloadKey: 'dailyOxygenSaturation',
          parseValue: (obj, dp) => {
            const val =
              obj.averagePercentage !== undefined
                ? Number(obj.averagePercentage)
                : extractNumericValue(dp.value ?? obj);
            return val !== null && Number.isFinite(val) && val >= 70 && val <= 100
              ? round1(val)
              : null;
          },
          assign: (acc, val) => {
            acc.spo2AvgPct = val;
          },
        },
        {
          progressLabel: 'Sincronizando frecuencia respiratoria...',
          warningLabel: 'frecuencia respiratoria',
          dataType: 'daily-respiratory-rate',
          filterField: 'daily_respiratory_rate.date',
          payloadKey: 'dailyRespiratoryRate',
          parseValue: (obj, dp) => {
            const val =
              obj.breathsPerMinute !== undefined
                ? Number(obj.breathsPerMinute)
                : extractNumericValue(dp.value ?? obj);
            return val !== null && Number.isFinite(val) && val >= 4 && val <= 40
              ? round1(val)
              : null;
          },
          assign: (acc, val) => {
            acc.respiratoryRateBrpm = val;
          },
        },
        {
          progressLabel: 'Sincronizando temperatura cutánea...',
          warningLabel: 'temperatura cutánea',
          dataType: 'daily-sleep-temperature-derivations',
          filterField: 'daily_sleep_temperature_derivations.date',
          payloadKey: 'dailySleepTemperatureDerivations',
          parseValue: (obj) => extractSkinTempDeviationC(obj),
          assign: (acc, val) => {
            acc.skinTempDeviationC = val;
          },
        },
      ];

      for (const metric of extraDailyMetrics) {
        stepIdx += 1;
        if (!ctx.updateSyncProgress(stepIdx, totalStepsCount, metric.progressLabel)) {
          return { stepIdx, aborted: true, weightsToUpsert };
        }
        try {
          const points = await apiClient.fetchReconciledPoints(
            accessToken,
            metric.dataType,
            `${metric.filterField} >= "${startIso}"`
          );
          for (const rawPt of points) {
            const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
            const obj = (dp[metric.payloadKey] ?? dp) as Record<string, unknown>;
            const interval = (dp.interval ?? {}) as Record<string, unknown>;
            const dateIso =
              extractDateIsoFromCivil(obj.date) ??
              extractDateIsoFromCivil(interval.civilStartTime) ??
              parseTimestampIso(interval.startTime, ctx.timeZone)?.dateIso;
            if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;
            const val = metric.parseValue(obj, dp);
            if (val !== null) {
              metric.assign(ensureDay(dateIso), val);
            }
          }
        } catch (err) {
          if (apiClient.isPartialPermissionOrMissingError(err)) {
            warnings.push(`${metric.warningLabel}: ${(err as Error).message}`);
          } else {
            throw err;
          }
        }
      }


      // 9. Weight (:reconcile)
      stepIdx += 1;
      if (!ctx.updateSyncProgress(stepIdx, totalStepsCount, 'Sincronizando peso corporal...')) {
        return { stepIdx, aborted: true, weightsToUpsert };
      }
  try {
        const weightPoints = await apiClient.fetchReconciledPoints(
          accessToken,
          'weight',
          `weight.sample_time.civil_time >= "${startIso}"`
        );
        for (const rawPt of weightPoints) {
          const dp = (rawPt.dataPoint ?? rawPt) as Record<string, unknown>;
          const weightObj = (dp.weight ?? dp) as Record<string, unknown>;
          const sampleTime = (weightObj.sampleTime ?? dp.sampleTime ?? dp.interval ?? {}) as Record<
            string,
            unknown
          >;
          const tsParsed =
            parseTimestampIso(sampleTime.physicalTime ?? sampleTime.startTime, ctx.timeZone) ??
            parseTimestampIso(dp.sampleTime, ctx.timeZone);
          const dateIso =
            extractDateIsoFromCivil(sampleTime.civilTime ?? dp.civilTime) ?? tsParsed?.dateIso;
          if (!dateIso || dateIso < startIso || dateIso > todayIso) continue;

          let kg: number | null = null;
          if (weightObj.weightGrams !== undefined) {
            const grams = Number(weightObj.weightGrams);
            if (Number.isFinite(grams) && grams > 0) kg = grams / 1000;
          } else {
            kg = extractNumericValue(weightObj.kilograms ?? dp.value ?? weightObj);
          }
          if (kg !== null && Number.isFinite(kg) && kg >= 20 && kg <= 400) {
            weightsToUpsert.push({
              dateIso,
              weightKg: round1(kg),
              measuredAtMs: tsParsed?.ms ?? 0,
            });
          }
        }
        weightsToUpsert.sort(
          (a, b) => a.dateIso.localeCompare(b.dateIso) || a.measuredAtMs - b.measuredAtMs
        );
      } catch (err) {
        if (apiClient.isPartialPermissionOrMissingError(err)) {
          warnings.push(`peso: ${(err as Error).message}`);
        } else {
          throw err;
        }
      }

  return { stepIdx, aborted: false, weightsToUpsert };
}
