import type { AppLocale } from '../../../../shared/i18n.js';
import type {
  HealthBiometricVectorDTO,
  HealthTelemetryDTO,
} from '../../../../shared/types.js';
import { shiftDateIso } from '../../../utils/time.js';
import {
  computeReadinessBreakdown,
  computeReadinessFromScores,
  computeRobustZScore,
  extractClockHHMM,
  mean,
  median,
  ROBUST_Z_MIN_SCALE,
  round1,
  round2,
  stdDev,
} from '../../analytics/health-features.js';
import {
  computeShiftedSleepSpanHours,
  computeSleepEfficiencyPct,
  evaluateVectorStatus,
  getNumbersFromLogs,
  type DayComputedMetrics,
  type RawHealthLogRow,
} from './helpers.js';

export function createDayMetricsCalculator(
  rawLogs: RawHealthLogRow[],
  logByDate: ReadonlyMap<string, RawHealthLogRow>,
  todayIso: string,
  sleepGoalMinutes: number
): (dateIso: string) => DayComputedMetrics {
  const computedByDate = new Map<string, DayComputedMetrics>();

  return (dateIso: string): DayComputedMetrics => {
    const cached = computedByDate.get(dateIso);
    if (cached) return cached;

    if (dateIso > todayIso) {
      const emptyFuture: DayComputedMetrics = {
        row: null,
        readiness: {
          score: null,
          label: 'sin_datos',
          components: { hrvZ: null, rhrZ: null, sleepDebt7dMin: null },
        },
        breakdown: {
          base: 70,
          hrvDeltaPts: 0,
          rhrDeltaPts: 0,
          sleepDebtPenaltyPts: 0,
          strainPenaltyPts: 0,
        },
        hrv7dAvg: null,
        hrvBaseMean: null,
        hrvBaseSd: null,
        hrvBandRange: null,
        hrvZ: null,
        rhr7dAvg: null,
        rhrBaseMean: null,
        rhrBaseSd: null,
        rhrBandRange: null,
        rhrZ: null,
        resp7dAvg: null,
        respBaseMean: null,
        respBaseSd: null,
        respiratoryZ: null,
        spo27dAvg: null,
        spo2BaseMean: null,
        spo2BaseSd: null,
        spo2Z: null,
        temp7dAvg: null,
        tempBaseMean: null,
        tempBaseSd: null,
        sleepDebt7dMin: null,
        sleepEfficiencyPct: null,
        bedtimeHHMM: null,
        waketimeHHMM: null,
        sleepSpanHours: null,
        bedShiftedHours: null,
        wakeShiftedHours: null,
      };
      computedByDate.set(dateIso, emptyFuture);
      return emptyFuture;
    }

    const row = logByDate.get(dateIso) ?? null;
    const w30Start = shiftDateIso(dateIso, -30);
    const w7Start = shiftDateIso(dateIso, -6);

    const logs30: typeof rawLogs = [];
    for (let offset = 30; offset >= 1; offset -= 1) {
      const r = logByDate.get(shiftDateIso(dateIso, -offset));
      if (r) logs30.push(r);
    }
    const logs7: typeof rawLogs = [];
    for (let offset = 6; offset >= 0; offset -= 1) {
      const r = logByDate.get(shiftDateIso(dateIso, -offset));
      if (r) logs7.push(r);
    }
    void w30Start;
    void w7Start;

    const hrv30 = getNumbersFromLogs(logs30, (r) => r.hrv_ms);
    const hrv7 = getNumbersFromLogs(logs7, (r) => r.hrv_ms);
    const rhr30 = getNumbersFromLogs(logs30, (r) => r.resting_hr_bpm);
    const rhr7 = getNumbersFromLogs(logs7, (r) => r.resting_hr_bpm);
    const resp30 = getNumbersFromLogs(logs30, (r) => r.respiratory_rate_brpm);
    const resp7 = getNumbersFromLogs(logs7, (r) => r.respiratory_rate_brpm);
    const spo230 = getNumbersFromLogs(logs30, (r) => r.spo2_avg_pct);
    const spo27 = getNumbersFromLogs(logs7, (r) => r.spo2_avg_pct);
    const temp30 = getNumbersFromLogs(logs30, (r) => r.skin_temp_deviation_c);
    const temp7 = getNumbersFromLogs(logs7, (r) => r.skin_temp_deviation_c);
    const sleep7 = getNumbersFromLogs(logs7, (r) =>
      r.sleep_minutes != null && r.sleep_minutes > 0 ? r.sleep_minutes : null
    );

    const hrvCurrent = row?.hrv_ms != null ? round1(row.hrv_ms) : null;
    const rhrCurrent = row?.resting_hr_bpm != null ? Math.round(row.resting_hr_bpm) : null;
    const respCurrent = row?.respiratory_rate_brpm != null ? round1(row.respiratory_rate_brpm) : null;
    const spo2Current = row?.spo2_avg_pct != null ? round1(row.spo2_avg_pct) : null;
    const tempCurrent = row?.skin_temp_deviation_c != null ? round2(row.skin_temp_deviation_c) : null;

    const hrvMeanRaw = mean(hrv30);
    const hrvSdRaw = stdDev(hrv30);
    const hrvBaseMean = hrvMeanRaw !== null ? round1(hrvMeanRaw) : null;
    const hrvBaseSd = hrvSdRaw !== null ? round1(hrvSdRaw) : null;
    const hrvBandRange: [number, number] | null =
      hrvMeanRaw !== null && hrvSdRaw !== null
        ? [round1(Math.max(0, hrvMeanRaw - hrvSdRaw)), round1(hrvMeanRaw + hrvSdRaw)]
        : null;

    const rhrMeanRaw = mean(rhr30);
    const rhrSdRaw = stdDev(rhr30);
    const rhrBaseMean = rhrMeanRaw !== null ? round1(rhrMeanRaw) : null;
    const rhrBaseSd = rhrSdRaw !== null ? round1(rhrSdRaw) : null;
    const rhrBandRange: [number, number] | null =
      rhrMeanRaw !== null && rhrSdRaw !== null
        ? [round1(Math.max(20, rhrMeanRaw - rhrSdRaw)), round1(rhrMeanRaw + rhrSdRaw)]
        : null;

    const respMeanRaw = mean(resp30);
    const respSdRaw = stdDev(resp30);
    const spo2MeanRaw = mean(spo230);
    const spo2SdRaw = stdDev(spo230);
    const tempMeanRaw = mean(temp30);
    const tempSdRaw = stdDev(temp30);

    const hrvZ = computeRobustZScore(hrvCurrent, hrv30, ROBUST_Z_MIN_SCALE.hrvMs);
    const rhrZ = computeRobustZScore(rhrCurrent, rhr30, ROBUST_Z_MIN_SCALE.rhrBpm);
    const respiratoryZ = computeRobustZScore(
      respCurrent,
      resp30,
      ROBUST_Z_MIN_SCALE.respiratoryRateBrpm
    );
    const spo2Z = computeRobustZScore(spo2Current, spo230);

    const sleepDebt7dMin =
      sleep7.length >= 3
        ? Math.round(
            (Math.max(
              0,
              sleep7.reduce((acc, m) => acc + (sleepGoalMinutes - m), 0)
            ) *
              7) /
              sleep7.length
          )
        : null;

    const hasDayBiometrics =
      row != null &&
      (row.hrv_ms != null ||
        row.resting_hr_bpm != null ||
        (row.sleep_minutes != null && row.sleep_minutes > 0));

    const readiness = hasDayBiometrics
      ? computeReadinessFromScores({
          hrvZ,
          rhrZ,
          sleepDebt7dMin,
          respiratoryZ,
          skinTempDeltaC: tempCurrent,
          spo2AvgPct: row?.spo2_avg_pct ?? null,
        })
      : {
          score: null,
          label: 'sin_datos' as const,
          components: { hrvZ: null, rhrZ: null, sleepDebt7dMin: null },
        };

    const breakdown = hasDayBiometrics
      ? computeReadinessBreakdown({
          hrvZ,
          rhrZ,
          sleepDebt7dMin,
          respiratoryZ,
          skinTempDeltaC: tempCurrent,
          spo2AvgPct: row?.spo2_avg_pct ?? null,
        })
      : {
          base: 70,
          hrvDeltaPts: 0,
          rhrDeltaPts: 0,
          sleepDebtPenaltyPts: 0,
          strainPenaltyPts: 0,
        };

    const bedtimeHHMM = extractClockHHMM(row?.sleep_start_at ?? null);
    const waketimeHHMM = extractClockHHMM(row?.sleep_end_at ?? null);
    const spanParsed = computeShiftedSleepSpanHours(bedtimeHHMM, waketimeHHMM);

    const result: DayComputedMetrics = {
      row,
      readiness,
      breakdown,
      hrv7dAvg: mean(hrv7) !== null ? round1(mean(hrv7)!) : null,
      hrvBaseMean,
      hrvBaseSd,
      hrvBandRange,
      hrvZ,
      rhr7dAvg: mean(rhr7) !== null ? round1(mean(rhr7)!) : null,
      rhrBaseMean,
      rhrBaseSd,
      rhrBandRange,
      rhrZ,
      resp7dAvg: mean(resp7) !== null ? round1(mean(resp7)!) : null,
      respBaseMean: respMeanRaw !== null ? round1(respMeanRaw) : null,
      respBaseSd: respSdRaw !== null ? round2(respSdRaw) : null,
      respiratoryZ,
      spo27dAvg: mean(spo27) !== null ? round1(mean(spo27)!) : null,
      spo2BaseMean: spo2MeanRaw !== null ? round1(spo2MeanRaw) : null,
      spo2BaseSd: spo2SdRaw !== null ? round2(spo2SdRaw) : null,
      spo2Z,
      temp7dAvg: mean(temp7) !== null ? round2(mean(temp7)!) : null,
      tempBaseMean: tempMeanRaw !== null ? round2(tempMeanRaw) : null,
      tempBaseSd: tempSdRaw !== null ? round2(tempSdRaw) : null,
      sleepDebt7dMin,
      sleepEfficiencyPct: computeSleepEfficiencyPct(
        row?.sleep_minutes ?? null,
        row?.sleep_awake_minutes ?? null
      ),
      bedtimeHHMM,
      waketimeHHMM,
      sleepSpanHours: spanParsed?.span ?? null,
      bedShiftedHours: spanParsed?.bedShiftedHours ?? null,
      wakeShiftedHours: spanParsed?.wakeShiftedHours ?? null,
    };

    computedByDate.set(dateIso, result);
    return result;
  };
}

export function buildAutonomicSnapshot(
  rawLogs: RawHealthLogRow[],
  todayIso: string,
  computeForDate: (dateIso: string) => DayComputedMetrics,
  locale: AppLocale = 'es'
): {
  referenceDateIso: string | null;
  snap: DayComputedMetrics | null;
  autonomicSnapshot: HealthTelemetryDTO['autonomicSnapshot'];
} {
  const en = locale === 'en';
  // Reference snapshot: most recent day with recovery/sleep telemetry up to todayIso
  const snapshotRow = [...rawLogs]
    .filter(
      (r) =>
        r.date_iso <= todayIso &&
        (r.hrv_ms != null ||
          r.resting_hr_bpm != null ||
          r.sleep_minutes != null ||
          r.spo2_avg_pct != null ||
          r.respiratory_rate_brpm != null ||
          r.skin_temp_deviation_c != null)
    )
    .at(-1);

  const referenceDateIso = snapshotRow?.date_iso ?? rawLogs.filter((r) => r.date_iso <= todayIso).at(-1)?.date_iso ?? null;
  const snap = referenceDateIso ? computeForDate(referenceDateIso) : null;
  const snapRow = snap?.row ?? null;

  const hrvZ = snap?.hrvZ ?? null;
  const rhrZ = snap?.rhrZ ?? null;
  const respZ = snap?.respiratoryZ ?? null;
  const tempVal = snapRow?.skin_temp_deviation_c != null ? round2(snapRow.skin_temp_deviation_c) : null;
  const spo2Val = snapRow?.spo2_avg_pct != null ? round1(snapRow.spo2_avg_pct) : null;
  const spo2Z = snap?.spo2Z ?? null;

  const triggeredMetrics: string[] = [];
  if (respZ !== null && respZ >= 2) {
    triggeredMetrics.push(
      en
        ? `RR ${round1(snapRow!.respiratory_rate_brpm!)} brpm (z +${respZ})`
        : `FR ${round1(snapRow!.respiratory_rate_brpm!)} rpm (z +${respZ})`
    );
  }
  if (tempVal !== null && (tempVal >= 0.5 || tempVal <= -0.8)) {
    triggeredMetrics.push(`Temp ${tempVal > 0 ? `+${tempVal}` : tempVal} °C`);
  }
  if (spo2Val !== null && spo2Val < 94 && (spo2Z === null || spo2Z <= -2)) {
    triggeredMetrics.push(spo2Z !== null ? `SpO₂ ${spo2Val}% (z ${spo2Z})` : `SpO₂ ${spo2Val}%`);
  }

  const hasAutonomicFatigue = (hrvZ !== null && hrvZ <= -1.5) || (rhrZ !== null && rhrZ >= 1.5);
  let strainStatus: 'ok' | 'watch' | 'alert' = 'ok';
  if (triggeredMetrics.length >= 2 || (triggeredMetrics.length === 1 && hasAutonomicFatigue)) {
    strainStatus = 'alert';
  } else if (
    triggeredMetrics.length === 1 ||
    (tempVal !== null && (tempVal >= 0.3 || tempVal <= -0.5)) ||
    (respZ !== null && respZ >= 1.2)
  ) {
    strainStatus = 'watch';
  }

  let autonomicState: HealthTelemetryDTO['autonomicSnapshot']['autonomicState'] = 'insufficient_data';
  let autonomicTitle = en ? 'Not enough nocturnal telemetry' : 'Sin telemetría nocturna suficiente';
  let autonomicSummary = en
    ? 'Sync Google Health or log HRV, resting HR and sleep to compute your autonomic state.'
    : 'Sincroniza Google Health o registra VFC, FC de reposo y sueño para calcular tu estado autonómico.';

  if (snap && (hrvZ !== null || rhrZ !== null || snap.readiness.score !== null)) {
    if (strainStatus === 'alert') {
      autonomicState = 'systemic_strain';
      autonomicTitle = en ? 'Nocturnal systemic strain' : 'Tensión sistémica nocturna';
      autonomicSummary = en
        ? `Deviation in nocturnal biosensors (${triggeredMetrics.join(' · ')}). Prioritize recovery and monitor symptoms.`
        : `Desviación en biosensores nocturnos (${triggeredMetrics.join(' · ')}). Conviene priorizar recuperación y vigilar síntomas.`;
    } else if ((hrvZ !== null && hrvZ <= -0.9) || (rhrZ !== null && rhrZ >= 0.9)) {
      autonomicState = 'sympathetic_load';
      autonomicTitle = en ? 'Accumulated sympathetic fatigue' : 'Fatiga simpática acumulada';
      autonomicSummary = en
        ? 'Sympathetic shift vs. your 30-day baseline (suppressed HRV or elevated resting HR). Dial back volume or intensity if it persists.'
        : 'Predominio simpático respecto a tu base de 30 días (VFC comprimida o FC reposo elevada). Ajusta volumen o intensidad si persiste.';
    } else if ((hrvZ !== null && hrvZ >= 0.6) && (rhrZ === null || rhrZ <= 0.3)) {
      autonomicState = 'supercompensation';
      autonomicTitle = en ? 'Parasympathetic supercompensation' : 'Supercompensación parasimpática';
      autonomicSummary = en
        ? 'HRV above your usual baseline with calm resting HR: favorable window for demanding sessions or PR attempts.'
        : 'VFC por encima de tu base habitual con pulso basal contenido: ventana favorable para cargas exigentes o intentos de marca.';
    } else {
      // Detección de deriva autonómica prolongada (baseline drift 7d vs mediana 90d)
      let driftDetected = false;
      const driftParts: string[] = [];
      if (referenceDateIso) {
        const logByDate = new Map<string, RawHealthLogRow>();
        for (const r of rawLogs) logByDate.set(r.date_iso, r);

        const logs90: RawHealthLogRow[] = [];
        for (let offset = 90; offset >= 1; offset -= 1) {
          const r = logByDate.get(shiftDateIso(referenceDateIso, -offset));
          if (r) logs90.push(r);
        }
        const logs7: RawHealthLogRow[] = [];
        for (let offset = 6; offset >= 0; offset -= 1) {
          const r = logByDate.get(shiftDateIso(referenceDateIso, -offset));
          if (r) logs7.push(r);
        }

        const hrv90 = getNumbersFromLogs(logs90, (r) => r.hrv_ms);
        const hrv7 = getNumbersFromLogs(logs7, (r) => r.hrv_ms);
        const rhr90 = getNumbersFromLogs(logs90, (r) => r.resting_hr_bpm);
        const rhr7 = getNumbersFromLogs(logs7, (r) => r.resting_hr_bpm);

        const hrvMed90 = hrv90.length >= 30 && hrv7.length >= 5 ? median(hrv90) : null;
        const hrv7Avg = snap.hrv7dAvg ?? (mean(hrv7) !== null ? round1(mean(hrv7)!) : null);
        if (hrvMed90 !== null && hrv7Avg !== null && hrv7Avg <= hrvMed90 * 0.88) {
          driftDetected = true;
          driftParts.push(
            en
              ? `7d HRV ${hrv7Avg} ms vs 90d median ${round1(hrvMed90)} ms`
              : `VFC 7d ${hrv7Avg} ms vs mediana 90d ${round1(hrvMed90)} ms`
          );
        }

        const rhrMed90 = rhr90.length >= 30 && rhr7.length >= 5 ? median(rhr90) : null;
        const rhr7Avg = snap.rhr7dAvg ?? (mean(rhr7) !== null ? round1(mean(rhr7)!) : null);
        if (rhrMed90 !== null && rhr7Avg !== null && rhr7Avg >= rhrMed90 + 4) {
          driftDetected = true;
          driftParts.push(
            en
              ? `7d resting HR ${rhr7Avg} bpm vs 90d median ${round1(rhrMed90)} bpm`
              : `FC reposo 7d ${rhr7Avg} bpm vs mediana 90d ${round1(rhrMed90)} bpm`
          );
        }
      }

      if (driftDetected) {
        autonomicState = 'sympathetic_load';
        autonomicTitle = en ? 'Prolonged autonomic drift (90d)' : 'Deriva autonómica prolongada (90d)';
        autonomicSummary = en
          ? `Even though your 30-day window has adapted, your 7-day average has drifted from the 90-day median (${driftParts.join(' · ')}). Prioritize recovery and review accumulated load.`
          : `Aunque la ventana de 30 días se ha adaptado, tu media de 7 días lleva desplazada respecto a la mediana de 90 días (${driftParts.join(' · ')}). Conviene priorizar recuperación y revisar la carga acumulada.`;
      } else {
        autonomicState = 'balanced';
        autonomicTitle = en ? 'Stable autonomic homeostasis' : 'Homeostasis autonómica estable';
        autonomicSummary = en
          ? 'Your nocturnal biometrics oscillate within your stable baseline range over the past 30 days.'
          : 'Tus biométricos nocturnos oscilan dentro de tu rango basal estable respecto a tus últimos 30 días.';
      }
    }
  }

  const vectors: HealthBiometricVectorDTO[] = [
    {
      key: 'hrv',
      label: en ? 'Nocturnal HRV' : 'VFC nocturna',
      unit: 'ms',
      current: snapRow?.hrv_ms != null ? round1(snapRow.hrv_ms) : null,
      avg7d: snap?.hrv7dAvg ?? null,
      baseline30dMean: snap?.hrvBaseMean ?? null,
      baseline30dSd: snap?.hrvBaseSd ?? null,
      zScore: hrvZ,
      status: evaluateVectorStatus('hrv', hrvZ, snapRow?.hrv_ms ?? null, snap?.sleepDebt7dMin ?? null),
      polarity: 'higher_better',
    },
    {
      key: 'rhr',
      label: en ? 'Resting HR' : 'FC reposo',
      unit: 'bpm',
      current: snapRow?.resting_hr_bpm ?? null,
      avg7d: snap?.rhr7dAvg ?? null,
      baseline30dMean: snap?.rhrBaseMean ?? null,
      baseline30dSd: snap?.rhrBaseSd ?? null,
      zScore: rhrZ,
      status: evaluateVectorStatus('rhr', rhrZ, snapRow?.resting_hr_bpm ?? null, snap?.sleepDebt7dMin ?? null),
      polarity: 'lower_better',
    },
    {
      key: 'respiratory_rate',
      label: en ? 'Respiratory rate' : 'Frec. respiratoria',
      unit: en ? 'brpm' : 'rpm',
      current: snapRow?.respiratory_rate_brpm != null ? round1(snapRow.respiratory_rate_brpm) : null,
      avg7d: snap?.resp7dAvg ?? null,
      baseline30dMean: snap?.respBaseMean ?? null,
      baseline30dSd: snap?.respBaseSd ?? null,
      zScore: respZ,
      status: evaluateVectorStatus(
        'respiratory_rate',
        respZ,
        snapRow?.respiratory_rate_brpm != null ? round1(snapRow.respiratory_rate_brpm) : null,
        snap?.sleepDebt7dMin ?? null
      ),
      polarity: 'lower_better',
    },
    {
      key: 'skin_temp',
      label: en ? 'Temp. deviation' : 'Desv. térmica',
      unit: '°C',
      current: tempVal,
      avg7d: snap?.temp7dAvg ?? null,
      baseline30dMean: snap?.tempBaseMean ?? null,
      baseline30dSd: snap?.tempBaseSd ?? null,
      zScore: null,
      status: evaluateVectorStatus('skin_temp', null, tempVal, snap?.sleepDebt7dMin ?? null),
      polarity: 'neutral_zero',
    },
    {
      key: 'spo2',
      label: en ? 'Avg. SpO₂' : 'SpO₂ media',
      unit: '%',
      current: spo2Val,
      avg7d: snap?.spo27dAvg ?? null,
      baseline30dMean: snap?.spo2BaseMean ?? null,
      baseline30dSd: snap?.spo2BaseSd ?? null,
      zScore: spo2Z,
      status: evaluateVectorStatus('spo2', spo2Z, spo2Val, snap?.sleepDebt7dMin ?? null),
      polarity: 'higher_better',
    },
    {
      key: 'sleep_debt',
      label: en ? '7d sleep debt' : 'Deuda sueño 7d',
      unit: 'min',
      current: snap?.sleepDebt7dMin ?? null,
      avg7d: null,
      baseline30dMean: null,
      baseline30dSd: null,
      zScore: null,
      status: evaluateVectorStatus('sleep_debt', null, snap?.sleepDebt7dMin ?? null, snap?.sleepDebt7dMin ?? null),
      polarity: 'lower_better',
    },
  ];

  return {
    referenceDateIso,
    snap,
    autonomicSnapshot: {
      dateIso: referenceDateIso,
      readiness: {
        score: snap?.readiness.score ?? null,
        label: snap?.readiness.label ?? 'sin_datos',
        breakdown: snap?.breakdown ?? {
          base: 70,
          hrvDeltaPts: 0,
          rhrDeltaPts: 0,
          sleepDebtPenaltyPts: 0,
          strainPenaltyPts: 0,
        },
      },
      autonomicState,
      autonomicTitle,
      autonomicSummary,
      nocturnalStrain: {
        status: strainStatus,
        triggeredMetrics,
        summary:
          triggeredMetrics.length > 0
            ? triggeredMetrics.join(' · ')
            : strainStatus === 'watch'
              ? en
                ? 'Mild thermal or respiratory shift under watch'
                : 'Ligera desviación térmica o respiratoria en observación'
              : en
                ? 'Nocturnal biosensors stable within baseline range'
                : 'Biosensores nocturnos estables dentro de rango basal',
      },
      vectors,
    },
  };
}
