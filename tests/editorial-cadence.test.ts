import { describe, expect, it } from 'vitest';
import {
  buildCoachInput,
  buildCoachLlmDigest,
  buildCoachPresetsAnalytics,
  type HealthDailyRow,
  type WorkoutLogRow,
} from '../src/server/services/analytics/index.js';
import {
  buildEditorialGuidance,
  rankSignalsWithEditorialCadence,
  type RecentCompletedReport,
} from '../src/server/services/health-coach/editorial-cadence.js';
import { numberCheck } from '../src/server/services/health-coach/validate.js';
import { verifyCoachOutputV2 } from '../src/server/services/health-coach/verifier.js';
import type { CoachOutputDTO } from '../src/shared/types.js';
import { shiftDateIso } from '../src/server/utils/time.js';

function makeDaily(dateIso: string, overrides: Partial<HealthDailyRow> = {}): HealthDailyRow {
  return {
    dateIso,
    steps: 8500,
    distanceMeters: 6200,
    activeCaloriesKcal: 420,
    totalCaloriesKcal: 2450,
    activeMinutes: 42,
    sleepMinutes: 365,
    sleepDeepMinutes: 70,
    sleepRemMinutes: 75,
    sleepLightMinutes: 220,
    sleepAwakeMinutes: 18,
    sleepStartAt: `${dateIso}T02:15:00`,
    sleepEndAt: `${dateIso}T08:20:00`,
    sleepSessions: 1,
    restingHrBpm: 54,
    hrvMs: 60,
    ...overrides,
  };
}

function makeStrengthWorkout(id: number, dateIso: string, effectiveSetsCount = 10): WorkoutLogRow {
  const [y, m, d] = dateIso.split('-').map(Number);
  const startedAt = Math.floor(Date.UTC(y!, m! - 1, d!, 18, 0, 0) / 1000);
  const sets: WorkoutLogRow['sets'] = Array.from({ length: effectiveSetsCount }, (_, idx) => ({
    exerciseId: 1,
    exerciseName: 'Press banca',
    muscleGroup: 'chest',
    secondaryMuscles: ['triceps', 'shoulders'],
    equipment: 'barbell',
    loadMode: 'weight',
    loadUnit: null,
    loadLabel: null,
    setNumber: idx + 1,
    setType: 'normal',
    weightKg: 80,
    reps: 8,
    rir: 2,
    isCompleted: true,
    isPr: false,
  }));

  return {
    id,
    dateIso,
    startedAt,
    durationMinutes: 58,
    name: 'Torso fuerza',
    routineName: 'Torso',
    preWorkout: false,
    notes: null,
    source: 'manual',
    exerciseType: null,
    activityKind: 'strength',
    linkedSource: null,
    caloriesKcal: 380,
    avgHrBpm: 124,
    activeZoneMinutes: 35,
    sets,
  };
}

function buildChronicBadSleepDataset(
  endIso: string,
  todayOverrides: Partial<HealthDailyRow> = {}
): { dailyLogs: HealthDailyRow[]; workouts: WorkoutLogRow[] } {
  const dailyLogs: HealthDailyRow[] = [];
  // 21 days of irregular late sleep + sleep debt, stable HRV/RHR baseline
  for (let i = 20; i >= 0; i -= 1) {
    const iso = shiftDateIso(endIso, -i);
    const isToday = i === 0;
    const lateHour = i % 2 === 0 ? '02:30:00' : '01:05:00';
    dailyLogs.push(
      makeDaily(iso, {
        sleepMinutes: 375,
        sleepStartAt: `${iso}T${lateHour}`,
        sleepEndAt: `${iso}T08:45:00`,
        steps: isToday ? 10400 : 7800,
        hrvMs: isToday ? 61 : 57 + (i % 6),
        restingHrBpm: isToday ? 54 : 53 + (i % 4),
        ...(isToday ? todayOverrides : {}),
      })
    );
  }
  const workouts = [makeStrengthWorkout(1, endIso, 10)];
  return { dailyLogs, workouts };
}

function makeReportOutput(overrides: Partial<CoachOutputDTO> = {}): CoachOutputDTO {
  return {
    titular: 'Deuda de sueño de 487 min y horario irregular',
    resumen: 'Arrastras deuda de sueño y horarios tardíos durante toda la semana.',
    logros: [],
    alertas: [
      {
        texto: 'Deuda de sueño elevada de 487 min y desviación al acostarte de 65 min.',
        metricas: ['Deuda sueño 487 min'],
        evidenceRefs: ['sig:sleep_debt_high', 'sig:circadian_irregularity'],
      },
    ],
    comparativa: [],
    diagnostico_cruzado: [],
    sugerencias: [{ texto: 'Adelanta la hora de acostarte 30 minutos esta noche.' }],
    hipotesis_nuevas: [],
    hipotesis_revisadas: [],
    ...overrides,
  };
}

describe('Señales de resiliencia y memoria editorial anti-monotonía', () => {
  const anchorIso = '2026-12-20';
  const goals = { stepsWeekly: 70000, sleepMinutes: 450, weightKg: null };

  it('detecta brote verde de sueño, resiliencia autonómica, cumplimiento de entreno y pasos', () => {
    const { dailyLogs, workouts } = buildChronicBadSleepDataset(anchorIso, {
      sleepMinutes: 440, // +65 min vs media previa de 375 min
      sleepStartAt: `${anchorIso}T00:40:00`, // >60 min antes que media previa (~01:48)
      sleepEndAt: `${anchorIso}T08:00:00`,
    });

    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: anchorIso,
      window: '30d',
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      weeklyWorkoutGoal: 4,
      todayIso: anchorIso,
    });

    const byKind = new Map(analytics.signals.map((s) => [s.kind, s]));
    expect(byKind.has('sleep_recovery_step')).toBe(true);
    expect(byKind.get('sleep_recovery_step')!.severity).toBe('positive');
    expect(byKind.has('autonomic_resilience')).toBe(true);
    expect(byKind.has('training_consistency')).toBe(true);
    expect(byKind.has('neat_goal_hit')).toBe(true);

    // Evidence catalog includes the new positive signals
    expect(analytics.v2?.evidenceCatalog.byId['sig:sleep_recovery_step']).toBeDefined();
    expect(analytics.v2?.evidenceCatalog.byId['sig:autonomic_resilience']).toBeDefined();
    expect(analytics.v2?.evidenceCatalog.byId['sig:training_consistency']).toBeDefined();
    expect(analytics.v2?.evidenceCatalog.byId['sig:neat_goal_hit']).toBeDefined();
  });

  it('alterna cadencia ~50%: tregua tras mención en D-1, recordatorio tras día de tregua y rotación de foco', () => {
    const { dailyLogs, workouts } = buildChronicBadSleepDataset(anchorIso);
    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: anchorIso,
      window: '30d',
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      weeklyWorkoutGoal: 4,
      todayIso: anchorIso,
    });

    // Caso 1: ayer (D-1) ya se señaló el sueño crónico -> hoy entra en tregua
    const yesterdaySleepReport: RecentCompletedReport[] = [
      {
        rangeStart: shiftDateIso(anchorIso, -1),
        rangeEnd: shiftDateIso(anchorIso, -1),
        edition: 'final',
        output: makeReportOutput(),
      },
    ];
    const mutedGuidance = buildEditorialGuidance({
      period: 'day',
      edition: 'final',
      rangeEnd: anchorIso,
      analytics,
      recentReports: yesterdaySleepReport,
    });

    expect(mutedGuidance.mutedChronicTopics.map((m) => m.topic)).toContain('sleep_schedule_debt');
    expect(mutedGuidance.recommendedFocus).toBe('training_performance');
    expect(mutedGuidance.recentHeadlines[0]).not.toContain('487');
    expect(mutedGuidance.recentHeadlines[0]).toContain('#');

    // Al reordenar topSignals en día de tregua, las señales positivas/entreno suben por encima de deuda de sueño
    const reranked = rankSignalsWithEditorialCadence(analytics.signals, mutedGuidance);
    const trainIdx = reranked.findIndex((s) => s.kind === 'training_consistency');
    const debtIdx = reranked.findIndex((s) => s.kind === 'sleep_debt_high');
    expect(trainIdx).toBeGreaterThanOrEqual(0);
    expect(debtIdx).toBeGreaterThanOrEqual(0);
    expect(trainIdx).toBeLessThan(debtIdx);

    // Caso 2: ayer (D-1) fue día de tregua (titular de fuerza sin alerta de sueño), pero D-2 sí mencionó sueño -> hoy toca recordatorio (~50%)
    const alternatingHistory: RecentCompletedReport[] = [
      {
        rangeStart: shiftDateIso(anchorIso, -1),
        rangeEnd: shiftDateIso(anchorIso, -1),
        edition: 'final',
        output: makeReportOutput({
          titular: 'Sesión sólida de torso manteniendo volumen',
          alertas: [],
        }),
      },
      {
        rangeStart: shiftDateIso(anchorIso, -2),
        rangeEnd: shiftDateIso(anchorIso, -2),
        edition: 'final',
        output: makeReportOutput(),
      },
    ];
    const reminderGuidance = buildEditorialGuidance({
      period: 'day',
      edition: 'final',
      rangeEnd: anchorIso,
      analytics,
      recentReports: alternatingHistory,
    });

    expect(reminderGuidance.mutedChronicTopics.map((m) => m.topic)).not.toContain(
      'sleep_schedule_debt'
    );
    expect(reminderGuidance.scheduledReminderTopics.map((r) => r.topic)).toContain(
      'sleep_schedule_debt'
    );
  });

  it('rompe la tregua inmediatamente si hay empeoramiento agudo del sueño (<5h)', () => {
    const { dailyLogs, workouts } = buildChronicBadSleepDataset(anchorIso, {
      sleepMinutes: 270, // 4h 30m -> ruptura aguda
    });
    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: anchorIso,
      window: '30d',
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      weeklyWorkoutGoal: 4,
      todayIso: anchorIso,
    });

    const yesterdaySleepReport: RecentCompletedReport[] = [
      {
        rangeStart: shiftDateIso(anchorIso, -1),
        rangeEnd: shiftDateIso(anchorIso, -1),
        edition: 'final',
        output: makeReportOutput(),
      },
    ];
    const guidance = buildEditorialGuidance({
      period: 'day',
      edition: 'final',
      rangeEnd: anchorIso,
      analytics,
      recentReports: yesterdaySleepReport,
    });

    expect(guidance.acuteBreakoutTopics).toContain('sleep_schedule_debt');
    expect(guidance.mutedChronicTopics.map((m) => m.topic)).not.toContain('sleep_schedule_debt');
  });

  it('mantiene numberCheck limpio (sin números obsoletos de titulares previos) y valida informes con alertas vacías en día de tregua', () => {
    const { dailyLogs, workouts } = buildChronicBadSleepDataset(anchorIso);
    const fullInput = buildCoachInput({
      period: 'day',
      rangeStart: anchorIso,
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      todayIso: anchorIso,
    });
    const analytics = buildCoachPresetsAnalytics({
      period: 'day',
      rangeStart: anchorIso,
      window: '30d',
      dailyLogs,
      bodyMetrics: [],
      workouts,
      goals,
      weeklyWorkoutGoal: 4,
      todayIso: anchorIso,
    });
    const guidance = buildEditorialGuidance({
      period: 'day',
      edition: 'final',
      rangeEnd: anchorIso,
      analytics,
      recentReports: [
        {
          rangeStart: shiftDateIso(anchorIso, -1),
          rangeEnd: shiftDateIso(anchorIso, -1),
          edition: 'final',
          output: makeReportOutput({
            titular: 'Alerta antigua con cifra inventada 743 min',
          }),
        },
      ],
    });
    const digest = buildCoachLlmDigest({
      scope: 'overview',
      input: fullInput,
      analytics,
      editorialGuidance: guidance,
    });

    // 743 from yesterday's headline must NOT leak into allowed numbers
    const staleCheck = numberCheck('Cifra antigua 743 min no debería pasar.', digest.payload);
    expect(staleCheck.unmatched).toContain('743');

    // A cooldown-day report with empty alertas and positive logros passes verifyCoachOutputV2
    const cooldownOutput: CoachOutputDTO = {
      titular: 'Cumplimiento sólido en torso y buena respuesta autonómica',
      resumen:
        'Completaste 10 series efectivas de torso con 10400 pasos y tu HRV se mantuvo firme en 61 ms.',
      logros: [
        {
          texto: 'Sacaste adelante 10 series efectivas de press banca manteniendo RIR 2.',
          metricas: ['10 series efectivas'],
          evidenceRefs: ['sig:training_consistency'],
        },
        {
          texto: 'Tu HRV aguantó en 61 ms y alcanzaste 10400 pasos frente a la referencia diaria de 10000.',
          metricas: ['HRV 61 ms', '10400 pasos'],
          evidenceRefs: ['sig:autonomic_resilience', 'sig:neat_goal_hit'],
        },
      ],
      alertas: [],
      comparativa: [],
      diagnostico_cruzado: [],
      sugerencias: [{ texto: 'Mantén el buen ritmo de pasos mañana y prioriza recuperación.' }],
      hipotesis_nuevas: [],
      hipotesis_revisadas: [],
    };
    const verification = verifyCoachOutputV2({
      output: cooldownOutput,
      evidenceById: analytics.v2!.evidenceCatalog.byId,
      groundingData: { briefing: digest.payload, toolOutputs: [] },
    });
    expect(verification.passed).toBe(true);
  });
});
