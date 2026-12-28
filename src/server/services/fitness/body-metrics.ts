import type Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { bodyMetrics } from '../../db/schema.js';
import type { BodyMetricDTO, BodyMetricSource } from '../../../shared/types.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../../utils/time.js';
import { computeWeightEmaSeries } from '../../../shared/body-metrics.js';
import { normalizeOptionalText, round1, type FitnessDbContext } from './shared.js';

export interface UpsertBodyMetricInput {
  dateIso?: string;
  source?: BodyMetricSource;
  weightKg?: number | null;
  bodyFatPct?: number | null;
  muscleMassKg?: number | null;
  waistCm?: number | null;
  chestCm?: number | null;
  hipCm?: number | null;
  armCm?: number | null;
  thighCm?: number | null;
  notes?: string | null;
}

export function getBodyMetricById(ctx: FitnessDbContext, id: number): BodyMetricDTO | null {
  const r = ctx.sqlite
    .prepare(
      `SELECT id, date_iso, measured_at, source, weight_kg, body_fat_pct, muscle_mass_kg,
              waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm, notes, updated_at
       FROM body_metrics
       WHERE id = ?
       LIMIT 1`
    )
    .get(id) as
    | {
        id: number;
        date_iso: string;
        measured_at: number;
        source: string;
        weight_kg: number | null;
        body_fat_pct: number | null;
        muscle_mass_kg: number | null;
        waist_cm: number | null;
        chest_cm: number | null;
        hip_cm: number | null;
        arm_cm: number | null;
        thigh_cm: number | null;
        notes: string | null;
        updated_at: number;
      }
    | undefined;
  if (!r) return null;
  return {
    id: r.id,
    dateIso: r.date_iso,
    measuredAt: r.measured_at,
    source: r.source as BodyMetricSource,
    weightKg: r.weight_kg != null ? round1(r.weight_kg) : null,
    bodyFatPct: r.body_fat_pct != null ? round1(r.body_fat_pct) : null,
    muscleMassKg: r.muscle_mass_kg != null ? round1(r.muscle_mass_kg) : null,
    waistCm: r.waist_cm != null ? round1(r.waist_cm) : null,
    chestCm: r.chest_cm != null ? round1(r.chest_cm) : null,
    hipCm: r.hip_cm != null ? round1(r.hip_cm) : null,
    armCm: r.arm_cm != null ? round1(r.arm_cm) : null,
    thighCm: r.thigh_cm != null ? round1(r.thigh_cm) : null,
    notes: r.notes,
    updatedAt: r.updated_at,
  };
}

export function listBodyMetrics(ctx: FitnessDbContext, limit = 180): BodyMetricDTO[] {
  const rows = ctx.sqlite
    .prepare(
      `SELECT id, date_iso, measured_at, source, weight_kg, body_fat_pct, muscle_mass_kg,
              waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm, notes, updated_at
       FROM body_metrics
       ORDER BY date_iso DESC, measured_at DESC, id DESC
       LIMIT ?`
    )
    .all(Math.min(Math.max(limit, 1), 1000)) as Array<{
    id: number;
    date_iso: string;
    measured_at: number;
    source: string;
    weight_kg: number | null;
    body_fat_pct: number | null;
    muscle_mass_kg: number | null;
    waist_cm: number | null;
    chest_cm: number | null;
    hip_cm: number | null;
    arm_cm: number | null;
    thigh_cm: number | null;
    notes: string | null;
    updated_at: number;
  }>;

  return rows.map((r) => ({
    id: r.id,
    dateIso: r.date_iso,
    measuredAt: r.measured_at,
    source: r.source as BodyMetricSource,
    weightKg: r.weight_kg != null ? round1(r.weight_kg) : null,
    bodyFatPct: r.body_fat_pct != null ? round1(r.body_fat_pct) : null,
    muscleMassKg: r.muscle_mass_kg != null ? round1(r.muscle_mass_kg) : null,
    waistCm: r.waist_cm != null ? round1(r.waist_cm) : null,
    chestCm: r.chest_cm != null ? round1(r.chest_cm) : null,
    hipCm: r.hip_cm != null ? round1(r.hip_cm) : null,
    armCm: r.arm_cm != null ? round1(r.arm_cm) : null,
    thighCm: r.thigh_cm != null ? round1(r.thigh_cm) : null,
    notes: r.notes,
    updatedAt: r.updated_at,
  }));
}

export function upsertBodyMetric(
  ctx: FitnessDbContext,
  input: UpsertBodyMetricInput
): BodyMetricDTO {
  const now = nowUnix();
  const dateIso = input.dateIso ?? getTodayIsoMadrid(new Date(), ctx.timeZone);
  const source = input.source ?? 'manual';

  const existing = ctx.sqlite
    .prepare(
      `SELECT id, weight_kg, body_fat_pct, muscle_mass_kg, waist_cm, chest_cm, hip_cm, arm_cm, thigh_cm, notes
       FROM body_metrics
       WHERE date_iso = ? AND source = ?
       LIMIT 1`
    )
    .get(dateIso, source) as
    | {
        id: number;
        weight_kg: number | null;
        body_fat_pct: number | null;
        muscle_mass_kg: number | null;
        waist_cm: number | null;
        chest_cm: number | null;
        hip_cm: number | null;
        arm_cm: number | null;
        thigh_cm: number | null;
        notes: string | null;
      }
    | undefined;

  if (existing) {
    ctx.db
      .update(bodyMetrics)
      .set({
        measuredAt: now,
        weightKg: input.weightKg !== undefined ? input.weightKg : existing.weight_kg,
        bodyFatPct: input.bodyFatPct !== undefined ? input.bodyFatPct : existing.body_fat_pct,
        muscleMassKg:
          input.muscleMassKg !== undefined ? input.muscleMassKg : existing.muscle_mass_kg,
        waistCm: input.waistCm !== undefined ? input.waistCm : existing.waist_cm,
        chestCm: input.chestCm !== undefined ? input.chestCm : existing.chest_cm,
        hipCm: input.hipCm !== undefined ? input.hipCm : existing.hip_cm,
        armCm: input.armCm !== undefined ? input.armCm : existing.arm_cm,
        thighCm: input.thighCm !== undefined ? input.thighCm : existing.thigh_cm,
        notes:
          input.notes !== undefined ? normalizeOptionalText(input.notes) : existing.notes,
        updatedAt: now,
      })
      .where(eq(bodyMetrics.id, existing.id))
      .run();

    return getBodyMetricById(ctx, existing.id)!;
  }

  const res = ctx.db
    .insert(bodyMetrics)
    .values({
      dateIso,
      measuredAt: now,
      source,
      weightKg: input.weightKg ?? null,
      bodyFatPct: input.bodyFatPct ?? null,
      muscleMassKg: input.muscleMassKg ?? null,
      waistCm: input.waistCm ?? null,
      chestCm: input.chestCm ?? null,
      hipCm: input.hipCm ?? null,
      armCm: input.armCm ?? null,
      thighCm: input.thighCm ?? null,
      notes: normalizeOptionalText(input.notes),
      updatedAt: now,
    })
    .run();

  const newId = Number(res.lastInsertRowid);
  return getBodyMetricById(ctx, newId)!;
}

export function deleteBodyMetric(ctx: FitnessDbContext, id: number): boolean {
  const res = ctx.db.delete(bodyMetrics).where(eq(bodyMetrics.id, id)).run();
  if (res.changes > 0) {
    ctx.sqlite
      .prepare('DELETE FROM coach_embeddings WHERE doc_key = ?')
      .run(`body:${id}`);
    return true;
  }
  return false;
}

export function computeBodySummary(
  sqlite: Database.Database,
  todayIso: string
): {
  latestWeightKg: number | null;
  weightDelta30dKg: number | null;
  latestBodyFatPct: number | null;
  latestWaistCm: number | null;
} {
  const latestWeightRow = sqlite
    .prepare(
      `SELECT date_iso, weight_kg
       FROM body_metrics
       WHERE weight_kg IS NOT NULL AND date_iso <= ?
       ORDER BY date_iso DESC, measured_at DESC, id DESC
       LIMIT 1`
    )
    .get(todayIso) as { date_iso: string; weight_kg: number } | undefined;

  const latestFatRow = sqlite
    .prepare(
      `SELECT body_fat_pct FROM body_metrics
       WHERE body_fat_pct IS NOT NULL AND date_iso <= ?
       ORDER BY date_iso DESC, measured_at DESC, id DESC
       LIMIT 1`
    )
    .get(todayIso) as { body_fat_pct: number } | undefined;

  const latestWaistRow = sqlite
    .prepare(
      `SELECT waist_cm FROM body_metrics
       WHERE waist_cm IS NOT NULL AND date_iso <= ?
       ORDER BY date_iso DESC, measured_at DESC, id DESC
       LIMIT 1`
    )
    .get(todayIso) as { waist_cm: number } | undefined;

  let weightDelta30dKg: number | null = null;
  if (latestWeightRow) {
    const targetIso = shiftDateIso(todayIso, -30);
    const minFallbackIso = shiftDateIso(latestWeightRow.date_iso, -90);
    const refRow =
      (sqlite
        .prepare(
          `SELECT weight_kg FROM body_metrics
           WHERE weight_kg IS NOT NULL AND date_iso <= ? AND date_iso < ? AND date_iso >= ?
           ORDER BY date_iso DESC, measured_at DESC, id DESC
           LIMIT 1`
        )
        .get(targetIso, latestWeightRow.date_iso, minFallbackIso) as
        | { weight_kg: number }
        | undefined) ??
      (sqlite
        .prepare(
          `SELECT weight_kg FROM body_metrics
           WHERE weight_kg IS NOT NULL AND date_iso < ? AND date_iso >= ?
           ORDER BY date_iso ASC, measured_at ASC, id ASC
           LIMIT 1`
        )
        .get(latestWeightRow.date_iso, minFallbackIso) as { weight_kg: number } | undefined);

    if (refRow) {
      weightDelta30dKg = round1(latestWeightRow.weight_kg - refRow.weight_kg);
    }
  }

  return {
    latestWeightKg: latestWeightRow ? round1(latestWeightRow.weight_kg) : null,
    weightDelta30dKg,
    latestBodyFatPct: latestFatRow ? round1(latestFatRow.body_fat_pct) : null,
    latestWaistCm: latestWaistRow ? round1(latestWaistRow.waist_cm) : null,
  };
}

export function computeBodyEmaSummary(
  sqlite: Database.Database,
  todayIso: string
): { emaWeightKg: number | null; emaWeightDelta30dKg: number | null } {
  const cutoffIso = shiftDateIso(todayIso, -180);
  const rows = sqlite
    .prepare(
      `SELECT date_iso, weight_kg
       FROM body_metrics
       WHERE weight_kg IS NOT NULL AND date_iso >= ? AND date_iso <= ?
       ORDER BY date_iso ASC, measured_at ASC, id ASC`
    )
    .all(cutoffIso, todayIso) as Array<{ date_iso: string; weight_kg: number }>;
  const series = computeWeightEmaSeries(
    rows.map((r) => ({ dateIso: r.date_iso, weightKg: r.weight_kg }))
  );
  if (series.length === 0) {
    return { emaWeightKg: null, emaWeightDelta30dKg: null };
  }
  const latest = series[series.length - 1]!;
  const targetIso = shiftDateIso(todayIso, -30);
  const minFallbackIso = shiftDateIso(latest.dateIso, -90);
  let refPoint: (typeof series)[number] | undefined;
  for (let i = series.length - 2; i >= 0; i -= 1) {
    const pt = series[i]!;
    if (pt.dateIso <= targetIso && pt.dateIso < latest.dateIso && pt.dateIso >= minFallbackIso) {
      refPoint = pt;
      break;
    }
  }
  if (!refPoint) {
    refPoint = series.find(
      (pt) => pt.dateIso < latest.dateIso && pt.dateIso >= minFallbackIso
    );
  }
  return {
    emaWeightKg: latest.emaWeightKg,
    emaWeightDelta30dKg: refPoint ? round1(latest.emaWeightKg - refPoint.emaWeightKg) : null,
  };
}
