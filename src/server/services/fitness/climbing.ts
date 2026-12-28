import type Database from 'better-sqlite3';
import { fitnessClimbingRoutes } from '../../db/schema.js';
import type { ClimbingColorId, FitnessClimbingRouteDTO } from '../../../shared/types.js';
import {
  computeClimbingRouteScore,
  formatClimbingRouteLabel,
  formatClimbingRouteShortBadge,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../shared/climbing.js';
import { normalizeOptionalText, type FitnessDbContext } from './shared.js';

export interface ClimbingRouteInput {
  routeNumber?: number;
  colors?: ClimbingColorId[];
  manualGrade?: string | null;
  attempts?: number;
  isCompleted?: boolean;
  completedAt?: number | null;
  notes?: string | null;
}

export function parseClimbingColorsJson(raw: string | null | undefined): ClimbingColorId[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? normalizeClimbingColors(parsed) : [];
  } catch {
    return [];
  }
}

export function insertClimbingRoutes(
  ctx: FitnessDbContext,
  workoutId: number,
  routes: ReadonlyArray<ClimbingRouteInput>,
  now: number
): void {
  routes.forEach((r, idx) => {
    const colors = normalizeClimbingColors(r.colors);
    const manualGrade = normalizeManualClimbingGrade(r.manualGrade);
    const gradeScore = computeClimbingRouteScore(colors, manualGrade);
    if (gradeScore <= 0) {
      throw new Error(`La ruta #${idx + 1} debe tener al menos un color o un grado válido`);
    }
    ctx.db
      .insert(fitnessClimbingRoutes)
      .values({
        workoutId,
        routeNumber: r.routeNumber ?? idx + 1,
        colorsJson: JSON.stringify(colors),
        manualGrade,
        gradeScore,
        attempts: Math.max(1, Math.min(100, Math.round(r.attempts ?? 1))),
        isCompleted: r.isCompleted === false ? 0 : 1,
        isPr: 0,
        completedAt: r.isCompleted === false ? null : (r.completedAt ?? null),
        notes: normalizeOptionalText(r.notes),
        createdAt: now,
      })
      .run();
  });
}

export function recomputeClimbingPrs(sqlite: Database.Database): void {
  const rows = sqlite
    .prepare(
      `SELECT r.id, r.workout_id, r.grade_score, r.is_completed, r.is_pr
       FROM fitness_climbing_routes r
       JOIN fitness_workouts w ON w.id = r.workout_id
       ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC, r.route_number ASC, r.id ASC`
    )
    .all() as Array<{
    id: number;
    workout_id: number;
    grade_score: number;
    is_completed: number;
    is_pr: number;
  }>;

  const updatePr = sqlite.prepare('UPDATE fitness_climbing_routes SET is_pr = ? WHERE id = ?');
  let bestScore = 0;
  let baselineWorkoutId: number | null = null;

  for (const r of rows) {
    let nextIsPr = 0;
    if (r.is_completed === 1 && r.grade_score > 0) {
      if (baselineWorkoutId === null) {
        baselineWorkoutId = r.workout_id;
        if (r.grade_score > bestScore) bestScore = r.grade_score;
      } else if (r.workout_id === baselineWorkoutId) {
        if (r.grade_score > bestScore) bestScore = r.grade_score;
      } else if (r.grade_score > bestScore + 1e-6) {
        bestScore = r.grade_score;
        nextIsPr = 1;
      }
    }

    if (nextIsPr !== r.is_pr) {
      updatePr.run(nextIsPr, r.id);
    }
  }
}

export function loadClimbingRoutesByWorkout(
  sqlite: Database.Database,
  workoutIds: ReadonlyArray<number>
): Map<number, FitnessClimbingRouteDTO[]> {
  const routesByWorkout = new Map<number, FitnessClimbingRouteDTO[]>();
  if (workoutIds.length === 0) return routesByWorkout;

  const placeholders = workoutIds.map(() => '?').join(',');
  const routeRows = sqlite
    .prepare(
      `SELECT id, workout_id, route_number, colors_json, manual_grade, grade_score,
              attempts, is_completed, is_pr, completed_at, notes
       FROM fitness_climbing_routes
       WHERE workout_id IN (${placeholders})
       ORDER BY workout_id ASC, route_number ASC, id ASC`
    )
    .all(...workoutIds) as Array<{
    id: number;
    workout_id: number;
    route_number: number;
    colors_json: string;
    manual_grade: string | null;
    grade_score: number;
    attempts: number;
    is_completed: number;
    is_pr: number;
    completed_at: number | null;
    notes: string | null;
  }>;

  for (const r of routeRows) {
    const colors = parseClimbingColorsJson(r.colors_json);
    const manualGrade = normalizeManualClimbingGrade(r.manual_grade);
    const list = routesByWorkout.get(r.workout_id) ?? [];
    list.push({
      id: r.id,
      routeNumber: r.route_number,
      colors,
      manualGrade,
      gradeScore: r.grade_score,
      displayLabel: formatClimbingRouteLabel({ colors, manualGrade }),
      shortBadge: formatClimbingRouteShortBadge({ colors, manualGrade }),
      attempts: r.attempts,
      isCompleted: r.is_completed === 1,
      isPr: r.is_pr === 1,
      completedAt: r.completed_at ?? null,
      notes: r.notes,
    });
    routesByWorkout.set(r.workout_id, list);
  }

  return routesByWorkout;
}

export function countClimbingPrsInYear(
  sqlite: Database.Database,
  yearStartIso: string,
  yearEndIso: string
): number {
  const climbPrRow = sqlite
    .prepare(
      `SELECT COUNT(*) AS prs_year
       FROM fitness_climbing_routes r
       JOIN fitness_workouts w ON w.id = r.workout_id
       WHERE w.date_iso >= ? AND w.date_iso <= ? AND r.is_completed = 1 AND r.is_pr = 1`
    )
    .get(yearStartIso, yearEndIso) as { prs_year: number | null };
  return climbPrRow.prs_year ?? 0;
}
