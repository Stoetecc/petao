import type Database from 'better-sqlite3';
import { isValidIsoCalendarDate } from '../../shared/body-metrics.js';
import {
  DEFAULT_DAILY_TAGS,
  normalizeDiscomfortMap,
  normalizeTagSlug,
} from '../../shared/checkins.js';
import type {
  DailyCheckinDTO,
  DailyDiscomfortMap,
  DailyTagCategory,
  DailyTagColor,
  DailyTagDefinitionDTO,
} from '../../shared/types.js';
import { getTodayIsoMadrid, nowUnix, shiftDateIso } from '../utils/time.js';

export interface DailyCheckinRow {
  dateIso: string;
  energyScore: number | null;
  stressScore: number | null;
  tags: string[];
  discomforts: DailyDiscomfortMap;
  notes: string | null;
}

interface RawCheckinDbRow {
  date_iso: string;
  energy_score: number | null;
  stress_score: number | null;
  tags_json: string;
  discomforts_json: string;
  notes: string | null;
  updated_at: number;
}

interface RawTagDbRow {
  slug: string;
  label: string;
  category: string;
  color: string;
  is_builtin: number;
  archived: number;
  sort_order: number;
}

function parseTagsJson(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      const slug = normalizeTagSlug(item);
      if (!slug || seen.has(slug)) continue;
      seen.add(slug);
      out.push(slug);
    }
    return out;
  } catch {
    return [];
  }
}

function parseDiscomfortsJson(raw: string | null | undefined): DailyDiscomfortMap {
  if (!raw) return {};
  try {
    return normalizeDiscomfortMap(JSON.parse(raw));
  } catch {
    return {};
  }
}

function rowToCheckinDto(row: RawCheckinDbRow): DailyCheckinDTO {
  const tags = parseTagsJson(row.tags_json);
  const discomforts = parseDiscomfortsJson(row.discomforts_json);
  const notes = row.notes && row.notes.trim() ? row.notes.trim() : null;
  const hasAnyData =
    row.energy_score != null ||
    row.stress_score != null ||
    tags.length > 0 ||
    Object.keys(discomforts).length > 0 ||
    notes !== null;
  return {
    dateIso: row.date_iso,
    energyScore: row.energy_score,
    stressScore: row.stress_score,
    tags,
    discomforts,
    notes,
    hasAnyData,
    updatedAt: row.updated_at,
  };
}

function rowToTagDto(row: RawTagDbRow): DailyTagDefinitionDTO {
  return {
    slug: row.slug,
    label: row.label,
    category: row.category as DailyTagCategory,
    color: row.color as DailyTagColor,
    isBuiltin: row.is_builtin === 1,
    archived: row.archived === 1,
    sortOrder: row.sort_order,
  };
}

export function loadDailyCheckinRows(
  sqlite: Database.Database,
  startIso?: string,
  endIso?: string
): DailyCheckinRow[] {
  let sql =
    'SELECT date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, updated_at FROM daily_checkins';
  const args: string[] = [];
  const clauses: string[] = [];
  if (startIso) {
    clauses.push('date_iso >= ?');
    args.push(startIso);
  }
  if (endIso) {
    clauses.push('date_iso <= ?');
    args.push(endIso);
  }
  if (clauses.length > 0) {
    sql += ` WHERE ${clauses.join(' AND ')}`;
  }
  sql += ' ORDER BY date_iso ASC';

  const rows = sqlite.prepare(sql).all(...args) as RawCheckinDbRow[];
  return rows.map((r) => ({
    dateIso: r.date_iso,
    energyScore: r.energy_score,
    stressScore: r.stress_score,
    tags: parseTagsJson(r.tags_json),
    discomforts: parseDiscomfortsJson(r.discomforts_json),
    notes: r.notes && r.notes.trim() ? r.notes.trim() : null,
  }));
}

export function loadTagLabelMap(sqlite: Database.Database): Record<string, string> {
  const map: Record<string, string> = {};
  for (const t of DEFAULT_DAILY_TAGS) {
    map[t.slug] = t.label;
  }
  const rows = sqlite
    .prepare('SELECT slug, label FROM daily_tag_definitions')
    .all() as Array<{ slug: string; label: string }>;
  for (const r of rows) {
    map[r.slug] = r.label;
  }
  return map;
}

export class DailyCheckinNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DailyCheckinNotFoundError';
  }
}

export class DailyCheckinService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly timeZone: string
  ) {}

  getTodayIso(): string {
    return getTodayIsoMadrid(new Date(), this.timeZone);
  }

  listTags(includeArchived = false): DailyTagDefinitionDTO[] {
    const sql = includeArchived
      ? 'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions ORDER BY archived ASC, sort_order ASC, label ASC'
      : 'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions WHERE archived = 0 ORDER BY sort_order ASC, label ASC';
    const rows = this.sqlite.prepare(sql).all() as RawTagDbRow[];
    return rows.map(rowToTagDto);
  }

  createTag(input: {
    label: string;
    category?: DailyTagCategory;
    color?: DailyTagColor;
  }): DailyTagDefinitionDTO {
    const label = input.label.trim();
    const slug = normalizeTagSlug(label);
    if (slug.length < 2) {
      throw new Error('El nombre de la etiqueta debe tener al menos 2 caracteres válidos');
    }

    const existing = this.sqlite
      .prepare(
        'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions WHERE slug = ? LIMIT 1'
      )
      .get(slug) as RawTagDbRow | undefined;

    const ts = nowUnix();
    const category: DailyTagCategory = input.category ?? 'custom';
    const color: DailyTagColor = input.color ?? 'zinc';

    if (existing) {
      if (existing.archived === 0) {
        throw new Error(`Ya existe una etiqueta activa con ese nombre ("${existing.label}")`);
      }
      this.sqlite
        .prepare(
          `UPDATE daily_tag_definitions
           SET label = ?, category = ?, color = ?, archived = 0, updated_at = ?
           WHERE slug = ?`
        )
        .run(label, category, color, ts, slug);
      const updated = this.sqlite
        .prepare(
          'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions WHERE slug = ? LIMIT 1'
        )
        .get(slug) as RawTagDbRow;
      return rowToTagDto(updated);
    }

    const maxSortRow = this.sqlite
      .prepare('SELECT MAX(sort_order) AS max_sort FROM daily_tag_definitions')
      .get() as { max_sort: number | null } | undefined;
    const sortOrder = Math.max(200, (maxSortRow?.max_sort ?? 190) + 10);

    this.sqlite
      .prepare(
        `INSERT INTO daily_tag_definitions
           (slug, label, category, color, is_builtin, archived, sort_order, created_at, updated_at)
         VALUES (?, ?, ?, ?, 0, 0, ?, ?, ?)`
      )
      .run(slug, label, category, color, sortOrder, ts, ts);

    const created = this.sqlite
      .prepare(
        'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions WHERE slug = ? LIMIT 1'
      )
      .get(slug) as RawTagDbRow;
    return rowToTagDto(created);
  }

  updateTag(
    slug: string,
    patch: {
      label?: string;
      category?: DailyTagCategory;
      color?: DailyTagColor;
      archived?: boolean;
    }
  ): DailyTagDefinitionDTO {
    const cleanSlug = normalizeTagSlug(slug);
    const existing = this.sqlite
      .prepare(
        'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions WHERE slug = ? LIMIT 1'
      )
      .get(cleanSlug) as RawTagDbRow | undefined;

    if (!existing) {
      throw new DailyCheckinNotFoundError('Etiqueta no encontrada');
    }

    if (existing.is_builtin === 1 && patch.archived === true) {
      throw new Error('No se pueden archivar las etiquetas integradas');
    }

    const nextLabel = patch.label !== undefined ? patch.label.trim() : existing.label;
    const nextCategory = patch.category !== undefined ? patch.category : existing.category;
    const nextColor = patch.color !== undefined ? patch.color : existing.color;
    const nextArchived =
      patch.archived !== undefined ? (patch.archived ? 1 : 0) : existing.archived;
    const ts = nowUnix();

    this.sqlite
      .prepare(
        `UPDATE daily_tag_definitions
         SET label = ?, category = ?, color = ?, archived = ?, updated_at = ?
         WHERE slug = ?`
      )
      .run(nextLabel, nextCategory, nextColor, nextArchived, ts, cleanSlug);

    const updated = this.sqlite
      .prepare(
        'SELECT slug, label, category, color, is_builtin, archived, sort_order FROM daily_tag_definitions WHERE slug = ? LIMIT 1'
      )
      .get(cleanSlug) as RawTagDbRow;
    return rowToTagDto(updated);
  }

  getCheckin(dateIso: string): DailyCheckinDTO | null {
    if (!isValidIsoCalendarDate(dateIso)) {
      throw new Error('Formato de fecha YYYY-MM-DD inválido');
    }
    const row = this.sqlite
      .prepare(
        `SELECT date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, updated_at
         FROM daily_checkins
         WHERE date_iso = ?
         LIMIT 1`
      )
      .get(dateIso) as RawCheckinDbRow | undefined;
    return row ? rowToCheckinDto(row) : null;
  }

  listCheckins(opts?: { fromIso?: string; toIso?: string; days?: number }): DailyCheckinDTO[] {
    const todayIso = this.getTodayIso();
    const toIso = opts?.toIso && isValidIsoCalendarDate(opts.toIso) ? opts.toIso : todayIso;
    const days = Math.min(366, Math.max(1, Math.trunc(opts?.days ?? 60)));
    const fromIso =
      opts?.fromIso && isValidIsoCalendarDate(opts.fromIso)
        ? opts.fromIso
        : shiftDateIso(toIso, -(days - 1));

    const rows = this.sqlite
      .prepare(
        `SELECT date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, updated_at
         FROM daily_checkins
         WHERE date_iso >= ? AND date_iso <= ?
         ORDER BY date_iso DESC`
      )
      .all(fromIso, toIso) as RawCheckinDbRow[];
    return rows.map(rowToCheckinDto);
  }

  upsertCheckin(
    dateIso: string,
    input: {
      energyScore?: number | null;
      stressScore?: number | null;
      tags?: string[];
      discomforts?: DailyDiscomfortMap;
      notes?: string | null;
    }
  ): DailyCheckinDTO {
    if (!isValidIsoCalendarDate(dateIso)) {
      throw new Error('Formato de fecha YYYY-MM-DD inválido');
    }
    const todayIso = this.getTodayIso();
    if (dateIso > todayIso) {
      throw new Error('No se pueden registrar check-ins en fechas futuras');
    }

    const existing = this.getCheckin(dateIso);
    const energyScore =
      input.energyScore !== undefined ? input.energyScore : (existing?.energyScore ?? null);
    const stressScore =
      input.stressScore !== undefined ? input.stressScore : (existing?.stressScore ?? null);

    let tags: string[] = existing?.tags ?? [];
    if (input.tags !== undefined) {
      const seen = new Set<string>();
      tags = [];
      for (const raw of input.tags) {
        const slug = normalizeTagSlug(raw);
        if (!slug || seen.has(slug)) continue;
        seen.add(slug);
        tags.push(slug);
      }
    }

    const discomforts: DailyDiscomfortMap =
      input.discomforts !== undefined
        ? normalizeDiscomfortMap(input.discomforts)
        : (existing?.discomforts ?? {});

    const rawNotes = input.notes !== undefined ? input.notes : (existing?.notes ?? null);
    const notes = rawNotes && rawNotes.trim() ? rawNotes.trim() : null;

    const hasAnyData =
      energyScore !== null ||
      stressScore !== null ||
      tags.length > 0 ||
      Object.keys(discomforts).length > 0 ||
      notes !== null;

    const ts = nowUnix();
    const prevCheckin = this.getCheckin(dateIso);
    const prevHadPreWorkout = Boolean(prevCheckin?.tags.includes('pre_workout'));

    if (!hasAnyData) {
      const hasLegacyPreWorkout = Boolean(
        this.sqlite
          .prepare(
            'SELECT 1 FROM fitness_workouts WHERE date_iso = ? AND pre_workout = 1 LIMIT 1'
          )
          .get(dateIso)
      );

      if (hasLegacyPreWorkout) {
        // Conservamos fila vacía para que el override autoritativo (sin pre_workout) persista.
        this.sqlite
          .prepare(
            `INSERT INTO daily_checkins
               (date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, created_at, updated_at)
             VALUES (?, NULL, NULL, '[]', '{}', NULL, ?, ?)
             ON CONFLICT(date_iso) DO UPDATE SET
               energy_score = NULL,
               stress_score = NULL,
               tags_json = '[]',
               discomforts_json = '{}',
               notes = NULL,
               updated_at = excluded.updated_at`
          )
          .run(dateIso, ts, ts);
      } else {
        this.sqlite.prepare('DELETE FROM daily_checkins WHERE date_iso = ?').run(dateIso);
      }

      if (prevHadPreWorkout) {
        this.sqlite
          .prepare('UPDATE fitness_workouts SET pre_workout = 0 WHERE date_iso = ? AND pre_workout != 0')
          .run(dateIso);
      }

      return {
        dateIso,
        energyScore: null,
        stressScore: null,
        tags: [],
        discomforts: {},
        notes: null,
        hasAnyData: false,
        updatedAt: hasLegacyPreWorkout ? ts : null,
      };
    }

    const tagsJson = JSON.stringify(tags);
    const discomfortsJson = JSON.stringify(discomforts);

    this.sqlite
      .prepare(
        `INSERT INTO daily_checkins
           (date_iso, energy_score, stress_score, tags_json, discomforts_json, notes, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(date_iso) DO UPDATE SET
           energy_score = excluded.energy_score,
           stress_score = excluded.stress_score,
           tags_json = excluded.tags_json,
           discomforts_json = excluded.discomforts_json,
           notes = excluded.notes,
           updated_at = excluded.updated_at`
      )
      .run(dateIso, energyScore, stressScore, tagsJson, discomfortsJson, notes, ts, ts);

    const hasPreWorkout = tags.includes('pre_workout');
    if (hasPreWorkout) {
      this.sqlite
        .prepare('UPDATE fitness_workouts SET pre_workout = 1 WHERE date_iso = ? AND pre_workout != 1')
        .run(dateIso);
    } else if (prevHadPreWorkout) {
      this.sqlite
        .prepare('UPDATE fitness_workouts SET pre_workout = 0 WHERE date_iso = ? AND pre_workout != 0')
        .run(dateIso);
    }

    return {
      dateIso,
      energyScore,
      stressScore,
      tags,
      discomforts,
      notes,
      hasAnyData: true,
      updatedAt: ts,
    };
  }

  deleteCheckin(dateIso: string): void {
    if (!isValidIsoCalendarDate(dateIso)) {
      throw new Error('Formato de fecha YYYY-MM-DD inválido');
    }
    const prevHadPreWorkout = Boolean(this.getCheckin(dateIso)?.tags.includes('pre_workout'));
    this.sqlite.prepare('DELETE FROM daily_checkins WHERE date_iso = ?').run(dateIso);
    if (prevHadPreWorkout) {
      this.sqlite
        .prepare('UPDATE fitness_workouts SET pre_workout = 0 WHERE date_iso = ? AND pre_workout != 0')
        .run(dateIso);
    }
  }
}
