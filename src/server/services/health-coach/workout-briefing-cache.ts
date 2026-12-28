import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { normalizeAppLocale, type AppLocale } from '../../../shared/i18n.js';
import { round2, safeJsonParse } from '../../../shared/math.js';
import type {
  BodyMetricRow,
  CoachGoals,
  CoachProfileInput,
  DailyCheckinRow,
  HealthDailyRow,
  WorkoutLogRow,
} from '../analytics/index.js';

export interface PreWorkoutDataset {
  todayIso: string;
  dailyLogs: HealthDailyRow[];
  bodyMetrics: BodyMetricRow[];
  workouts: WorkoutLogRow[];
  dailyCheckins?: DailyCheckinRow[];
  tagLabels?: Record<string, string>;
  goals: CoachGoals;
  profile: CoachProfileInput;
}

export interface PreWorkoutRowCache {
  id: number;
  model: string | null;
  output_json: string | null;
  metrics_json: string | null;
}

export function roundToIncrement(val: number, step: number): number {
  return round2(Math.round(val / step) * step);
}

export function diffDaysIso(fromIso: string, toIso: string): number {
  const from = new Date(`${fromIso}T00:00:00Z`).getTime();
  const to = new Date(`${toIso}T00:00:00Z`).getTime();
  return Math.max(0, Math.round((to - from) / 86_400_000));
}

export function computeContextHash(context: unknown): string {
  return crypto.createHash('sha256').update(JSON.stringify(context)).digest('hex');
}

export function findCachedCoachRun<T>(params: {
  sqlite: Database.Database;
  kind: 'pre_workout' | 'post_workout';
  scope: string;
  rangeStart?: string;
  inputHash: string;
  model?: string;
}): { row: PreWorkoutRowCache; data: T; totalMs: number | null; locale: AppLocale } | null {
  const clauses = [`kind = ?`, `scope = ?`, `status = 'done'`, `input_hash = ?`];
  const args: Array<string> = [params.kind, params.scope, params.inputHash];
  if (params.rangeStart) {
    clauses.push(`period = 'day'`, `range_start = ?`);
    args.push(params.rangeStart);
  }
  if (params.model) {
    clauses.push(`model = ?`);
    args.push(params.model);
  }

  const row = params.sqlite
    .prepare(
      `SELECT id, model, output_json, metrics_json
       FROM coach_runs
       WHERE ${clauses.join(' AND ')}
       ORDER BY id DESC
       LIMIT 1`
    )
    .get(...args) as PreWorkoutRowCache | undefined;

  if (!row) return null;
  const data = safeJsonParse<T | null>(row.output_json, null);
  if (!data) return null;
  const metrics = safeJsonParse<{ totalMs?: number; locale?: string } | null>(row.metrics_json, null);
  return { row, data, totalMs: metrics?.totalMs ?? null, locale: normalizeAppLocale(metrics?.locale) ?? 'es' };
}
