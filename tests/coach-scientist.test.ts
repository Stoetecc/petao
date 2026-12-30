import Database from 'better-sqlite3';
import { afterEach, describe, expect, it } from 'vitest';
import { runMigrations } from '../src/server/db/migrate.js';
import {
  buildDayFeatureMap,
  type DayFeatureVector,
} from '../src/server/services/analytics/correlations.js';
import {
  cosineSimilarity,
  createExecutableHypothesis,
  decodeFloat32Blob,
  encodeFloat32Blob,
  listPlaybookEntries,
  searchEmbeddingDocs,
  upsertEmbeddingDoc,
} from '../src/server/services/health-coach/playbook-store.js';
import {
  computeCliffsDelta,
  discoverHypothesisCandidates,
  evaluateHypothesisRule,
  filterApplicablePlaybookRulesForSession,
  isRuleEvaluationDegenerate,
  runScientificCycle,
} from '../src/server/services/health-coach/scientist.js';
import { shiftDateIso } from '../src/server/utils/time.js';
import type { CoachHypothesisRuleDTO } from '../src/shared/types.js';

const openDbs: Database.Database[] = [];

function createMemoryDb(): Database.Database {
  const sqlite = new Database(':memory:');
  openDbs.push(sqlite);
  return sqlite;
}

afterEach(() => {
  while (openDbs.length > 0) {
    openDbs.pop()!.close();
  }
});

function makeDayVector(
  dateIso: string,
  overrides: Partial<DayFeatureVector> = {}
): DayFeatureVector {
  return {
    dateIso,
    steps: 8000,
    activeMinutes: 45,
    activeCaloriesKcal: 400,
    sleepMinutes: 450,
    sleepDeepMinutes: 90,
    sleepDeepPct: 20,
    sleepDebt7dMinutes: null,
    bedtimeShifted: 1410,
    restingHrBpm: 54,
    hrvMs: 60,
    acwr: null,
    trainingLoad: 25,
    effectiveSets: 10,
    climbingMinutes: 0,
    hasLoadWorkout: false,
    hasPreWorkout: false,
    hasAfternoonPreWorkout: false,
    workoutAvgRir: null,
    workoutPrCount: 0,
    workoutStartHour: null,
    hasClimbing: false,
    hasPullWorkout: false,
    weightedMuscleSets: {},
    cardiacEfficiency: null,
    intraSetRepDropPct: null,
    intraSetRirDrop: null,
    hasCheckin: false,
    perceivedEnergy: null,
    perceivedStress: null,
    tags: [],
    tagSet: new Set(),
    discomforts: {},
    maxDiscomfortSeverity: null,
    activeDiscomfortCount: 0,
    ...overrides,
  };
}

describe('Coach v2 DB Foundation, Scientist & Embeddings (H2)', () => {
  it('migración es idempotente y preserva intactos los datos de usuario', () => {
    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    const now = Math.floor(Date.now() / 1000);
    sqlite
      .prepare(
        `INSERT INTO fitness_workouts (name, date_iso, started_at, duration_minutes, created_at, updated_at)
         VALUES ('Torso A', '2026-10-01', ?, 60, ?, ?)`
      )
      .run(now, now, now);
    sqlite
      .prepare(
        `INSERT INTO body_metrics (date_iso, measured_at, source, weight_kg, waist_cm, updated_at)
         VALUES ('2026-10-01', ?, 'manual', 79.4, 82.0, ?)`
      )
      .run(now, now);
    sqlite
      .prepare(
        `INSERT INTO health_daily_logs (date_iso, steps, sleep_minutes, hrv_ms, updated_at)
         VALUES ('2026-10-01', 9123, 455, 64.2, ?)`
      )
      .run(now);

    // Segunda ejecución de runMigrations
    runMigrations(sqlite);

    const tables = new Set(
      (
        sqlite
          .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
          .all() as Array<{ name: string }>
      ).map((r) => r.name)
    );
    expect(tables.has('coach_playbook')).toBe(true);
    expect(tables.has('coach_embeddings')).toBe(true);
    expect(tables.has('coach_chat_threads')).toBe(true);
    expect(tables.has('coach_chat_messages')).toBe(true);

    const hypCols = new Set(
      (sqlite.prepare('PRAGMA table_info(coach_hypotheses)').all() as Array<{ name: string }>).map(
        (c) => c.name
      )
    );
    for (const col of ['title', 'domain', 'rule_json', 'eval_json', 'source']) {
      expect(hypCols.has(col)).toBe(true);
    }

    expect(
      (sqlite.prepare('SELECT COUNT(*) AS c FROM fitness_workouts').get() as { c: number }).c
    ).toBe(1);
    expect(
      (sqlite.prepare('SELECT COUNT(*) AS c FROM body_metrics').get() as { c: number }).c
    ).toBe(1);
    expect(
      (sqlite.prepare('SELECT COUNT(*) AS c FROM health_daily_logs').get() as { c: number }).c
    ).toBe(1);
  });

  it('computeCliffsDelta y evaluateHypothesisRule distinguen hipótesis confirmadas, refutadas e insuficientes', () => {
    expect(computeCliffsDelta([10, 12, 14], [1, 2, 3])).toBe(1);
    expect(computeCliffsDelta([1, 2, 3], [10, 12, 14])).toBe(-1);

    const start = '2026-08-01';
    const dayMap = new Map<string, DayFeatureVector>();
    for (let i = 0; i < 55; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevPre = i > 0 && (i - 1) % 3 === 0;
      dayMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasPreWorkout: i % 3 === 0,
          // Noche siguiente cae fuerte tras preWorkout
          sleepMinutes: prevPre ? 360 + (i % 4) * 5 : 465 + (i % 4) * 5,
          // HRV se mantiene prácticamente idéntica
          hrvMs: 60 + (i % 2),
        })
      );
    }

    const goals = { sleepMinutes: 450, stepsWeekly: 56000 };
    const rangeEnd = shiftDateIso(start, 54);

    const trueRule: CoachHypothesisRuleDTO = {
      condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    const resTrue = evaluateHypothesisRule({ rule: trueRule, dayMap, goals, rangeEnd });
    expect(resTrue.verdict).toBe('confirmed');
    expect(resTrue.cliffsDelta!).toBeLessThanOrEqual(-0.5);
    expect(resTrue.temporalConsistency).toBe(1);

    const falseRule: CoachHypothesisRuleDTO = {
      condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'hrvMs', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    const resFalse = evaluateHypothesisRule({ rule: falseRule, dayMap, goals, rangeEnd });
    expect(resFalse.verdict).toBe('refuted');

    const insufficientRule: CoachHypothesisRuleDTO = {
      ...trueRule,
      minSamplesPerGroup: 20,
    };
    const resOpen = evaluateHypothesisRule({ rule: insufficientRule, dayMap, goals, rangeEnd });
    expect(resOpen.verdict).toBe('open');
    expect(resOpen.effectSizeLabel).toBe('insuficiente');
  });

  it('soporta conditionWindowDays = 2 (escalada 48h previas -> RIR tirón)', () => {
    const start = '2026-08-01';
    const dayMap = new Map<string, DayFeatureVector>();
    for (let i = 0; i < 40; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const climbed = i % 5 === 0;
      const climbedRecently = climbed || (i - 1) % 5 === 0;
      const isPull = i % 2 === 1;
      dayMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasClimbing: climbed,
          hasPullWorkout: isPull,
          workoutAvgRir: isPull ? (climbedRecently ? 1.0 : 2.8) : null,
        })
      );
    }

    const rule: CoachHypothesisRuleDTO = {
      condition: { metric: 'hasClimbing', op: 'eq', ref: 'value', value: 1 },
      conditionWindowDays: 2,
      filter: { metric: 'hasPullWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 5,
    };

    const res = evaluateHypothesisRule({
      rule,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 39),
    });
    // Sin suficiente muestra fuera de muestra (walk-forward 70/30) no se auto-confirma
    expect(['confirmed', 'inconclusive']).toContain(res.verdict);
    expect(res.medianA!).toBeLessThan(res.medianB!);
  });

  it('runScientificCycle promueve hipótesis confirmadas al Playbook y detecta deriva reciente', () => {
    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    const start = '2026-06-01';
    const dayMap = new Map<string, DayFeatureVector>();
    // Primeros 75 días: pre-entreno recorta mucho el sueño
    for (let i = 0; i < 75; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevPre = i > 0 && (i - 1) % 3 === 0;
      dayMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasPreWorkout: i % 3 === 0,
          sleepMinutes: prevPre ? 360 : 470,
        })
      );
    }

    const rule: CoachHypothesisRuleDTO = {
      condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    createExecutableHypothesis(sqlite, {
      title: 'Pre-entreno reduce sueño',
      domain: 'sleep_autonomic',
      text: 'Los días con pre-entreno duermo menos esa noche.',
      metrics: ['preWorkout', 'sleepMinutes'],
      rule,
    });

    const c1 = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 74),
    });
    expect(c1.confirmedCount).toBe(1);
    expect(c1.promotedToPlaybook).toBe(1);
    const promoted = listPlaybookEntries(sqlite, 'observing');
    expect(promoted).toHaveLength(1);
    expect(promoted[0]!.driftNote).toContain('Confirmada en Laboratorio:');

    // Activación manual de 1 clic: observing -> active
    sqlite
      .prepare("UPDATE coach_playbook SET status = 'active', drift_note = NULL WHERE id = ?")
      .run(promoted[0]!.id);
    expect(listPlaybookEntries(sqlite, 'active')).toHaveLength(1);

    // Siguientes 45 días: adaptación invertida (ahora duerme más tras pre-entreno)
    for (let i = 75; i < 120; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevPre = (i - 1) % 3 === 0;
      dayMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasPreWorkout: i % 3 === 0,
          sleepMinutes: prevPre ? 495 : 430,
        })
      );
    }

    const c2 = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 119),
    });
    expect(c2.driftedPlaybookCount).toBe(1);
    const drifted = listPlaybookEntries(sqlite, 'drifted');
    expect(drifted).toHaveLength(1);
    expect(drifted[0]!.driftNote).toContain('invertido');
  });

  it('coach_embeddings guarda Float32Array sin pérdida y rankea por similitud coseno', () => {
    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    const v = [0.5, -0.25, 0.75, 0.125];
    const decoded = decodeFloat32Blob(encodeFloat32Blob(v));
    expect(decoded).toHaveLength(4);
    expect(decoded[0]).toBeCloseTo(0.5, 5);
    expect(decoded[1]).toBeCloseTo(-0.25, 5);

    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1, 5);

    upsertEmbeddingDoc(sqlite, {
      docKey: 'week:2026-09-07',
      docType: 'week_episode',
      dateIso: '2026-09-07',
      title: 'Semana de sobrecarga',
      contentText: 'ACWR alto y HRV baja',
      embedding: [0.9, 0.1, 0.0, 0.0],
      model: 'nomic-embed-text-v1.5',
    });
    upsertEmbeddingDoc(sqlite, {
      docKey: 'week:2026-09-14',
      docType: 'week_episode',
      dateIso: '2026-09-14',
      title: 'Semana de descarga',
      contentText: 'Sueño largo y recuperación alta',
      embedding: [0.0, 0.1, 0.9, 0.0],
      model: 'nomic-embed-text-v1.5',
    });
    upsertEmbeddingDoc(sqlite, {
      docKey: 'note:workout:12',
      docType: 'workout_note',
      dateIso: '2026-09-08',
      title: 'Nota banca',
      contentText: 'Hombro cargado',
      embedding: [0.85, 0.15, 0.0, 0.0],
      model: 'nomic-embed-text-v1.5',
    });

    const weekHits = searchEmbeddingDocs(sqlite, [0.95, 0.05, 0.0, 0.0], {
      docTypes: ['week_episode'],
      limit: 2,
    });
    expect(weekHits).toHaveLength(1);
    expect(weekHits[0]!.docKey).toBe('week:2026-09-07');
    expect(weekHits[0]!.score).toBeGreaterThan(0.95);
  });

  it('buildDayFeatureMap calcula acwr y sleepDebt7dMinutes y evaluateHypothesisRule los evalúa', () => {
    const start = '2026-08-01';
    const dailyLogs = [];
    for (let i = 0; i < 45; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const isSpikeWeek = i >= 32;
      dailyLogs.push({
        dateIso,
        steps: 8000,
        activeMinutes: isSpikeWeek ? 80 : 30,
        activeCaloriesKcal: 400,
        totalCaloriesKcal: 2400,
        distanceMeters: 6000,
        sleepMinutes: isSpikeWeek ? 370 : 460,
        sleepDeepMinutes: 90,
        sleepLightMinutes: 200,
        sleepRemMinutes: 80,
        sleepAwakeMinutes: 15,
        sleepStartAt: `${dateIso}T23:30:00Z`,
        sleepEndAt: `${dateIso}T07:00:00Z`,
        sleepSessions: 1,
        restingHrBpm: 54,
        hrvMs: isSpikeWeek ? 46 : 70,
        spo2AvgPct: null,
        respiratoryRateBrpm: null,
        skinTempDeviationC: null,
      });
    }

    const rangeEnd = shiftDateIso(start, 44);
    const dayMap = buildDayFeatureMap({
      dailyLogs,
      workouts: [],
      startIso: shiftDateIso(start, 28),
      endIso: rangeEnd,
      sleepGoalMinutes: 450,
    });

    const lastDay = dayMap.get(rangeEnd)!;
    expect(lastDay.acwr).not.toBeNull();
    expect(lastDay.acwr!).toBeGreaterThanOrEqual(1.25);
    expect(lastDay.sleepDebt7dMinutes).toBe(7 * (450 - 370));

    const acwrRule: CoachHypothesisRuleDTO = {
      condition: { metric: 'acwr', op: '>=', ref: 'value', value: 1.25 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 5,
    };
    const acwrEval = evaluateHypothesisRule({
      rule: acwrRule,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd,
    });
    // El motor walk-forward evita auto-confirmar sin réplica suficiente en el 30% out-of-sample
    expect(['confirmed', 'inconclusive']).toContain(acwrEval.verdict);

    const debtRule: CoachHypothesisRuleDTO = {
      condition: { metric: 'sleepDebt7dMinutes', op: '>=', ref: 'value', value: 180 },
      outcome: { metric: 'hrvMs', lagDays: 0, expectedDirection: 'down' },
      minSamplesPerGroup: 5,
    };
    const debtEval = evaluateHypothesisRule({
      rule: debtRule,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd,
    });
    expect(['confirmed', 'inconclusive']).toContain(debtEval.verdict);
  });

  it('isRuleEvaluationDegenerate detecta tautologías y grupos sin varianza, y discoverHypothesisCandidates respeta descartes', () => {
    const tautology: CoachHypothesisRuleDTO = {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'value', value: 400 },
      outcome: { metric: 'sleepMinutes', lagDays: 0, expectedDirection: 'down' },
    };
    expect(
      isRuleEvaluationDegenerate(tautology, {
        evaluatedAtIso: '2026-12-09',
        windowDays: 120,
        nA: 15,
        nB: 15,
        medianA: 350,
        medianB: 450,
        meanA: 350,
        meanB: 450,
        delta: -100,
        deltaPct: -22.2,
        cliffsDelta: -1,
        effectSizeLabel: 'grande',
        temporalConsistency: 1,
        verdict: 'confirmed',
        summary: 'tautology',
      })
    ).toBe(true);

    const unbalanced: CoachHypothesisRuleDTO = {
      condition: { metric: 'activeMinutes', op: '>', ref: 'value', value: 1.52 },
      outcome: { metric: 'trainingLoad', lagDays: 0, expectedDirection: 'down' },
    };
    expect(
      isRuleEvaluationDegenerate(unbalanced, {
        evaluatedAtIso: '2026-12-09',
        windowDays: 120,
        nA: 95,
        nB: 1,
        medianA: 0,
        medianB: 0,
        meanA: 18,
        meanB: 0,
        delta: 0,
        deltaPct: null,
        cliffsDelta: null,
        effectSizeLabel: 'insuficiente',
        temporalConsistency: null,
        verdict: 'open',
        summary: 'unbalanced',
      })
    ).toBe(true);

    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    const start = '2026-08-01';
    const dayMap = new Map<string, DayFeatureVector>();
    for (let i = 0; i < 60; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const shortSleep = i % 3 === 0;
      dayMap.set(
        dateIso,
        makeDayVector(dateIso, {
          sleepMinutes: shortSleep ? 355 : 465,
          hrvMs: shortSleep ? 48 : 74,
          restingHrBpm: shortSleep ? 60 : 52,
        })
      );
    }

    const goals = { sleepMinutes: 450, stepsWeekly: 56000 };
    const rangeEnd = shiftDateIso(start, 59);

    const disc1 = discoverHypothesisCandidates({ sqlite, dayMap, goals, rangeEnd, maxNew: 8 });
    expect(disc1.discoveredCount).toBeGreaterThanOrEqual(2);

    // No debe duplicar familias (lag 0 y lag 1 de sleep_short_hrv -> solo la mejor de la familia)
    const rows = sqlite
      .prepare('SELECT id, title, status FROM coach_hypotheses')
      .all() as Array<{ id: number; title: string; status: string }>;
    const hrvTitles = rows.filter((r) => r.title.includes('HRV'));
    expect(hrvTitles).toHaveLength(1);

    // Descartar manualmente una hipótesis y confirmar el resto
    sqlite.prepare("UPDATE coach_hypotheses SET status = 'refuted' WHERE id = ?").run(rows[0]!.id);
    const cycle = runScientificCycle({ sqlite, dayMap, goals, rangeEnd });
    expect(cycle.promotedToPlaybook).toBeGreaterThanOrEqual(1);

    // Archivar una entrada del playbook (promovida inicialmente en observing)
    const pb = listPlaybookEntries(sqlite, 'observing');
    expect(pb.length).toBeGreaterThanOrEqual(1);
    sqlite.prepare("UPDATE coach_playbook SET status = 'archived' WHERE id = ?").run(pb[0]!.id);

    // Re-ejecutar descubrimiento NO debe recrear ni la descartada ni la archivada
    const disc2 = discoverHypothesisCandidates({ sqlite, dayMap, goals, rangeEnd, maxNew: 8 });
    expect(disc2.discoveredCount).toBe(0);
  });

  it('listPlaybookEntries sin filtro devuelve todos los estados y tolera JSON corrupto en safeParse', () => {
    const sqlite = createMemoryDb();
    runMigrations(sqlite);
    const ts = Math.floor(Date.now() / 1000);

    sqlite
      .prepare(
        `INSERT INTO coach_playbook
           (slug, domain, title, summary, rule_json, stats_json, recent_eval_json, confidence, status, created_at, updated_at)
         VALUES
           ('rule-active', 'sueno', 'Activa', 'Resumen 1', '{"condition":{"metric":"steps","op":">","ref":"value","value":8000},"outcome":{"metric":"hrvMs","lagDays":0,"expectedDirection":"up"}}', NULL, NULL, 'alta', 'active', ?, ?),
           ('rule-drifted', 'carga', 'Deriva', 'Resumen 2', '{bad-json', '{corrupt', '[broken', 'media', 'drifted', ?, ?),
           ('rule-archived', 'carga', 'Archivada', 'Resumen 3', NULL, NULL, NULL, 'baja', 'archived', ?, ?)`
      )
      .run(ts, ts, ts, ts, ts, ts);

    const allEntries = listPlaybookEntries(sqlite);
    expect(allEntries).toHaveLength(3);
    expect(allEntries.map((e) => e.status).sort()).toEqual(['active', 'archived', 'drifted']);

    const drifted = allEntries.find((e) => e.slug === 'rule-drifted')!;
    expect(drifted.rule).toBeNull();
    expect(drifted.stats).toBeNull();
    expect(drifted.recentEval).toBeNull();
  });

  it('buildDayFeatureMap calcula readinessScore y evaluateHypothesisRule soporta lagDays 2 y 3 (48–72 h)', () => {
    const start = '2026-07-01';
    const dailyLogs = [];
    const workouts = [];
    for (let i = 0; i < 90; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const loaded2dAgo = i >= 2 && (i - 2) % 4 === 0;
      const loaded3dAgo = i >= 3 && (i - 3) % 4 === 0;
      const isLoadDay = i % 4 === 0;
      dailyLogs.push({
        dateIso,
        steps: 8500,
        activeMinutes: isLoadDay ? 90 : 35,
        activeCaloriesKcal: isLoadDay ? 650 : 320,
        totalCaloriesKcal: 2400,
        distanceMeters: 6000,
        sleepMinutes: loaded2dAgo ? 390 : 465,
        sleepDeepMinutes: 90,
        sleepLightMinutes: 200,
        sleepRemMinutes: 80,
        sleepAwakeMinutes: 15,
        sleepStartAt: `${dateIso}T23:30:00Z`,
        sleepEndAt: `${dateIso}T07:00:00Z`,
        sleepSessions: 1,
        restingHrBpm: loaded2dAgo || loaded3dAgo ? 59 : 51,
        hrvMs: loaded2dAgo ? 42 : loaded3dAgo ? 46 : 72,
        spo2AvgPct: null,
        respiratoryRateBrpm: null,
        skinTempDeviationC: null,
      });
      workouts.push({
        id: i + 1,
        name: isLoadDay ? 'Fuerza Pesada' : 'Descanso',
        routineName: null,
        dateIso,
        startedAt: Math.floor(new Date(`${dateIso}T18:00:00Z`).getTime() / 1000),
        durationMinutes: isLoadDay ? 75 : 0,
        notes: null,
        preWorkout: false,
        source: 'manual',
        linkedSource: null,
        exerciseType: null,
        distanceMeters: null,
        avgHrBpm: null,
        caloriesKcal: null,
        activeZoneMinutes: null,
        sets: isLoadDay
          ? Array.from({ length: 12 }, (_, idx) => ({
              exerciseId: 1,
              exerciseName: 'Sentadilla',
              muscleGroup: 'quads' as const,
              loadMode: 'weight' as const,
              loadUnit: 'kg',
              loadLabel: null,
              equipment: 'barbell' as const,
              setNumber: idx + 1,
              setType: 'normal' as const,
              weightKg: 100,
              reps: 6,
              rir: idx % 2 === 0 ? 1 : 2,
              isCompleted: true,
              isPr: false,
            }))
          : [],
      });
    }

    const rangeEnd = shiftDateIso(start, 89);
    const dayMap = buildDayFeatureMap({
      dailyLogs,
      workouts,
      startIso: shiftDateIso(start, 10),
      endIso: rangeEnd,
      sleepGoalMinutes: 450,
    });

    const sampleDay = dayMap.get(rangeEnd)!;
    expect(sampleDay.readinessScore).not.toBeNull();

    const ruleLag2: CoachHypothesisRuleDTO = {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    const evLag2 = evaluateHypothesisRule({
      rule: ruleLag2,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd,
    });
    expect(evLag2.verdict).toBe('confirmed');
    expect(evLag2.cliffsDelta!).toBeLessThanOrEqual(-0.5);

    const ruleLag3: CoachHypothesisRuleDTO = {
      condition: { metric: 'trainingLoad', op: '>', ref: 'median', value: 0 },
      outcome: { metric: 'readinessScore', lagDays: 3, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    const evLag3 = evaluateHypothesisRule({
      rule: ruleLag3,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd,
    });
    expect(evLag3.verdict).toBe('confirmed');
  });

  it('runScientificCycle recalibra stats/confidence, gestiona active ↔ observing ↔ drifted y respeta archived', () => {
    const sqlite = createMemoryDb();
    runMigrations(sqlite);

    const start = '2026-05-01';
    const dayMap = new Map<string, DayFeatureVector>();
    for (let i = 0; i < 60; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevPre = i > 0 && (i - 1) % 3 === 0;
      dayMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasPreWorkout: i % 3 === 0,
          sleepMinutes: prevPre ? 365 : 465,
        })
      );
    }

    const rule: CoachHypothesisRuleDTO = {
      condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    createExecutableHypothesis(sqlite, {
      title: 'Pre-entreno reduce sueño',
      domain: 'sleep_autonomic',
      text: 'Los días con pre-entreno duermo menos.',
      metrics: ['hasPreWorkout', 'sleepMinutes'],
      rule,
    });

    const c1 = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 59),
    });
    expect(c1.promotedToPlaybook).toBe(1);
    const promotedEntry = listPlaybookEntries(sqlite, 'observing')[0]!;
    expect(promotedEntry.driftNote).toContain('Confirmada en Laboratorio:');

    // Siguiente ciclo mantiene la regla en observing esperando activación manual (sin auto-activar)
    const cWait = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 59),
    });
    expect(cWait.reactivatedPlaybookCount).toBe(0);
    expect(listPlaybookEntries(sqlite, 'observing').some((e) => e.id === promotedEntry.id)).toBe(true);

    // Activamos manualmente antes de probar deriva/recuperación
    sqlite
      .prepare("UPDATE coach_playbook SET status = 'active', drift_note = NULL WHERE id = ?")
      .run(promotedEntry.id);
    const activeEntry = listPlaybookEntries(sqlite, 'active')[0]!;

    // Creamos también una regla archivada que NO debe reactivarse nunca
    const ts = Math.floor(Date.now() / 1000);
    sqlite
      .prepare(
        `INSERT INTO coach_playbook
           (slug, domain, title, summary, rule_json, confidence, status, created_at, updated_at)
         VALUES ('archived-keep', 'sleep_autonomic', 'Archivada manual', 'No reactivar', ?, 'alta', 'archived', ?, ?)`
      )
      .run(JSON.stringify(rule), ts, ts);

    // Marcamos la entrada activa como drifted y verificamos recuperación cuando el patrón se mantiene fuerte
    sqlite
      .prepare("UPDATE coach_playbook SET status = 'drifted', drift_note = 'deriva previa' WHERE id = ?")
      .run(activeEntry.id);

    const cRecover = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 59),
    });
    expect(cRecover.reactivatedPlaybookCount).toBe(1);
    const recovered = listPlaybookEntries(sqlite, 'active').find((e) => e.id === activeEntry.id)!;
    expect(recovered.driftNote).toBeNull();
    expect(recovered.confidence).toBe('alta');

    // La archivada sigue archivada intacta
    expect(listPlaybookEntries(sqlite, 'archived').some((e) => e.slug === 'archived-keep')).toBe(
      true
    );

    // Probamos transición observing (drift natural) -> active con señal fuerte en 45d
    sqlite
      .prepare("UPDATE coach_playbook SET status = 'observing', drift_note = 'En observación: moderado' WHERE id = ?")
      .run(activeEntry.id);
    const cFromObs = runScientificCycle({
      sqlite,
      dayMap,
      goals: { sleepMinutes: 450, stepsWeekly: 56000 },
      rangeEnd: shiftDateIso(start, 59),
    });
    expect(cFromObs.reactivatedPlaybookCount).toBe(1);
    expect(listPlaybookEntries(sqlite, 'active').some((e) => e.id === activeEntry.id)).toBe(true);
  });

  it('filterApplicablePlaybookRulesForSession oculta reglas no aplicables y detecta disparo hoy o arrastre 48h', () => {
    const todayIso = '2026-12-10';
    const dayMap = new Map<string, DayFeatureVector>();
    dayMap.set(shiftDateIso(todayIso, -2), makeDayVector(shiftDateIso(todayIso, -2), { trainingLoad: 65 }));
    dayMap.set(shiftDateIso(todayIso, -1), makeDayVector(shiftDateIso(todayIso, -1), { hasClimbing: true, trainingLoad: 20 }));
    dayMap.set(todayIso, makeDayVector(todayIso, { sleepMinutes: 480, trainingLoad: 20 }));

    const mkEntry = (id: number, title: string, rule: CoachHypothesisRuleDTO) => ({
      id,
      slug: `r-${id}`,
      domain: 'test',
      title,
      summary: title,
      rule,
      stats: {
        evaluatedAtIso: todayIso,
        windowDays: 120,
        nA: 10,
        nB: 10,
        medianA: 1,
        medianB: 2,
        meanA: 1,
        meanB: 2,
        delta: -1,
        deltaPct: -50,
        cliffsDelta: -0.5,
        effectSizeLabel: 'grande' as const,
        temporalConsistency: 1,
        verdict: 'confirmed' as const,
        summary: 'ok',
      },
      recentEval: null,
      confidence: 'alta' as const,
      status: 'active' as const,
      hypothesisId: null,
      driftNote: null,
      createdAt: 0,
      updatedAt: 0,
    });

    const sleepRule = mkEntry(1, 'Dormir poco baja RIR', {
      condition: { metric: 'sleepMinutes', op: '<', ref: 'goal_minus', value: 45 },
      filter: { metric: 'hasLoadWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
    });
    const climbPullRule = mkEntry(2, 'Escalar 48h penaliza tirón', {
      condition: { metric: 'hasClimbing', op: 'eq', ref: 'value', value: 1 },
      conditionWindowDays: 2,
      filter: { metric: 'hasPullWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'workoutAvgRir', lagDays: 0, expectedDirection: 'down' },
    });
    const loadLag2Rule = mkEntry(3, 'Carga alta baja Readiness (+2d)', {
      condition: { metric: 'trainingLoad', op: '>', ref: 'value', value: 50 },
      outcome: { metric: 'readinessScore', lagDays: 2, expectedDirection: 'down' },
    });

    const goals = { sleepMinutes: 450, stepsWeekly: 56000 };

    // Día de pierna: NO aplica sueño corto (durmió 480m) ni tirón; SÍ aplica arrastre +2d de carga alta
    const legDay = filterApplicablePlaybookRulesForSession({
      entries: [sleepRule, climbPullRule, loadLag2Rule],
      todayIso,
      dayMap,
      goals,
      sessionKind: 'strength',
      isPullRoutine: false,
      currentHour: 18,
    });
    expect(legDay.map((e) => e.id)).toEqual([3]);

    // Día de tirón: aplican escalada 48h + tirón (id 2) y arrastre +2d (id 3); sigue sin aplicar sueño corto
    const pullDay = filterApplicablePlaybookRulesForSession({
      entries: [sleepRule, climbPullRule, loadLag2Rule],
      todayIso,
      dayMap,
      goals,
      sessionKind: 'strength',
      isPullRoutine: true,
      currentHour: 18,
    });
    expect(pullDay.map((e) => e.id).sort()).toEqual([2, 3]);
  });

  it('no confirma con n_test < 5 ni con |cliffsDelta| < 0.33 y aplica FDR BH en descubrimiento', () => {
    const start = '2026-08-01';
    const smallTestMap = new Map<string, DayFeatureVector>();
    // 22 días total -> 70/30 deja ~7 días en test (n_test por grupo < 5)
    for (let i = 0; i < 22; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevPre = i > 0 && (i - 1) % 2 === 0;
      smallTestMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasPreWorkout: i % 2 === 0,
          sleepMinutes: prevPre ? 360 : 470,
        })
      );
    }
    const rule: CoachHypothesisRuleDTO = {
      condition: { metric: 'hasPreWorkout', op: 'eq', ref: 'value', value: 1 },
      outcome: { metric: 'sleepMinutes', lagDays: 1, expectedDirection: 'down' },
      minSamplesPerGroup: 6,
    };
    const goals = { sleepMinutes: 450, stepsWeekly: 56000 };
    const resSmall = evaluateHypothesisRule({
      rule,
      dayMap: smallTestMap,
      goals,
      rangeEnd: shiftDateIso(start, 21),
    });
    expect(resSmall.verdict).not.toBe('confirmed');

    // Señal débil (|d| ~ 0.20) en 60 días NO debe confirmar ni descubrirse
    const weakMap = new Map<string, DayFeatureVector>();
    for (let i = 0; i < 60; i += 1) {
      const dateIso = shiftDateIso(start, i);
      const prevPre = i > 0 && (i - 1) % 2 === 0;
      const base = prevPre ? 445 : 450;
      weakMap.set(
        dateIso,
        makeDayVector(dateIso, {
          hasPreWorkout: i % 2 === 0,
          sleepMinutes: base + ((i % 7) - 3) * 15,
        })
      );
    }
    const resWeak = evaluateHypothesisRule({
      rule,
      dayMap: weakMap,
      goals,
      rangeEnd: shiftDateIso(start, 59),
    });
    expect(resWeak.verdict).not.toBe('confirmed');

    const sqlite = createMemoryDb();
    runMigrations(sqlite);
    const discWeak = discoverHypothesisCandidates({
      sqlite,
      dayMap: weakMap,
      goals,
      rangeEnd: shiftDateIso(start, 59),
      maxNew: 8,
    });
    expect(discWeak.discoveredCount).toBe(0);
  });

  it('filtra reglas manuales por dominio y limita a 1 cuando hay cuantitativas aplicables', () => {
    const todayIso = '2026-12-10';
    const dayMap = new Map<string, DayFeatureVector>();
    dayMap.set(todayIso, makeDayVector(todayIso, { trainingLoad: 70 }));
    const goals = { sleepMinutes: 450, stepsWeekly: 56000 };

    const quant = {
      id: 1,
      slug: 'q-1',
      domain: 'carga',
      title: 'Carga alta',
      summary: 'Carga alta',
      rule: {
        condition: { metric: 'trainingLoad' as const, op: '>' as const, ref: 'value' as const, value: 50 },
        outcome: { metric: 'readinessScore' as const, lagDays: 0 as const, expectedDirection: 'down' as const },
      },
      stats: null,
      recentEval: null,
      confidence: 'alta' as const,
      status: 'active' as const,
      hypothesisId: null,
      driftNote: null,
      createdAt: 0,
      updatedAt: 0,
    };
    const mkManual = (id: number, domain: string, title: string, summary: string) => ({
      ...quant,
      id,
      slug: `m-${id}`,
      domain,
      title,
      summary,
      rule: null,
    });

    const manualClimb = mkManual(2, 'escalada', 'Regleta', 'Calienta dedos antes de bloques.');
    const manualSleepNoMatch = mkManual(3, 'sleep_autonomic', 'Dormir', 'Evita pantallas de noche.');
    const manualSleepMatch = mkManual(4, 'sueno', 'Recuperación fuerza', 'Dormir bien mejora RIR en fuerza.');
    const manualGeneral = mkManual(5, 'sinergias', 'Hidratación', 'Bebe agua.');

    const strengthRes = filterApplicablePlaybookRulesForSession({
      entries: [quant, manualClimb, manualSleepNoMatch, manualSleepMatch, manualGeneral],
      todayIso,
      dayMap,
      goals,
      sessionKind: 'strength',
      isPullRoutine: false,
      currentHour: 18,
      limit: 5,
    });
    // Excluye escalada (no indoor_climbing) y sleep_autonomic sin keywords; capa manuales a 1
    expect(strengthRes.map((e) => e.id)).toEqual([1, 4]);

    const climbRes = filterApplicablePlaybookRulesForSession({
      entries: [manualClimb, manualSleepNoMatch],
      todayIso,
      dayMap,
      goals,
      sessionKind: 'indoor_climbing',
      isPullRoutine: false,
      currentHour: 18,
      limit: 5,
    });
    expect(climbRes.map((e) => e.id)).toEqual([2]);
  });
});
