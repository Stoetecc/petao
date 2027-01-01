import type Database from 'better-sqlite3';
import type {
  CoachEmbeddingDocType,
  CoachHypothesisEvalDTO,
  CoachHypothesisRuleDTO,
  CoachPlaybookEntryDTO,
  CoachPlaybookStatus,
} from '../../../shared/types.js';
import { nowUnix } from '../../utils/time.js';

interface PlaybookRow {
  id: number;
  slug: string;
  domain: string;
  title: string;
  summary: string;
  rule_json: string | null;
  stats_json: string | null;
  recent_eval_json: string | null;
  confidence: string;
  status: string;
  hypothesis_id: number | null;
  drift_note: string | null;
  created_at: number;
  updated_at: number;
}

interface EmbeddingSearchRow {
  doc_key: string;
  doc_type: string;
  date_iso: string;
  title: string;
  content_text: string;
  metadata_json: string;
  embedding_blob: Buffer;
}

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function mapPlaybookRow(row: PlaybookRow): CoachPlaybookEntryDTO {
  return {
    id: row.id,
    slug: row.slug,
    domain: row.domain,
    title: row.title,
    summary: row.summary,
    rule: safeParse<CoachHypothesisRuleDTO | null>(row.rule_json, null),
    stats: safeParse<CoachHypothesisEvalDTO | null>(row.stats_json, null),
    recentEval: safeParse<CoachHypothesisEvalDTO | null>(row.recent_eval_json, null),
    confidence: (row.confidence as CoachPlaybookEntryDTO['confidence']) || 'media',
    status: (row.status as CoachPlaybookStatus) || 'active',
    hypothesisId: row.hypothesis_id,
    driftNote: row.drift_note,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listPlaybookEntries(
  sqlite: Database.Database,
  status?: CoachPlaybookStatus
): CoachPlaybookEntryDTO[] {
  const rows = status
    ? (sqlite
        .prepare('SELECT * FROM coach_playbook WHERE status = ? ORDER BY updated_at DESC, id DESC')
        .all(status) as PlaybookRow[])
    : (sqlite
        .prepare('SELECT * FROM coach_playbook ORDER BY updated_at DESC, id DESC')
        .all() as PlaybookRow[]);
  return rows.map(mapPlaybookRow);
}

export function upsertPlaybookEntry(
  sqlite: Database.Database,
  entry: {
    slug: string;
    domain: string;
    title: string;
    summary: string;
    rule: CoachHypothesisRuleDTO | null;
    stats: CoachHypothesisEvalDTO | null;
    recentEval?: CoachHypothesisEvalDTO | null;
    confidence: 'alta' | 'media' | 'baja';
    status?: CoachPlaybookStatus;
    hypothesisId?: number | null;
    driftNote?: string | null;
    nowEpochSec?: number;
  }
): CoachPlaybookEntryDTO {
  const ts = entry.nowEpochSec ?? nowUnix();
  const status: CoachPlaybookStatus = entry.status ?? 'active';
  const ruleJson = entry.rule ? JSON.stringify(entry.rule) : null;
  const statsJson = entry.stats ? JSON.stringify(entry.stats) : null;
  const recentEvalJson = entry.recentEval ? JSON.stringify(entry.recentEval) : null;

  sqlite
    .prepare(
      `INSERT INTO coach_playbook
         (slug, domain, title, summary, rule_json, stats_json, recent_eval_json,
          confidence, status, hypothesis_id, drift_note, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET
         domain = excluded.domain,
         title = excluded.title,
         summary = excluded.summary,
         rule_json = excluded.rule_json,
         stats_json = excluded.stats_json,
         recent_eval_json = COALESCE(excluded.recent_eval_json, coach_playbook.recent_eval_json),
         confidence = excluded.confidence,
         status = CASE
           WHEN coach_playbook.status = 'archived' THEN 'archived'
           WHEN coach_playbook.status = 'active' AND excluded.status = 'observing' THEN 'active'
           ELSE excluded.status
         END,
         hypothesis_id = COALESCE(excluded.hypothesis_id, coach_playbook.hypothesis_id),
         drift_note = CASE
           WHEN coach_playbook.status = 'archived' THEN coach_playbook.drift_note
           WHEN coach_playbook.status = 'active' AND excluded.status = 'observing' THEN coach_playbook.drift_note
           ELSE excluded.drift_note
         END,
         updated_at = excluded.updated_at`
    )
    .run(
      entry.slug,
      entry.domain,
      entry.title,
      entry.summary,
      ruleJson,
      statsJson,
      recentEvalJson,
      entry.confidence,
      status,
      entry.hypothesisId ?? null,
      entry.driftNote ?? null,
      ts,
      ts
    );

  const saved = sqlite
    .prepare('SELECT * FROM coach_playbook WHERE slug = ? LIMIT 1')
    .get(entry.slug) as PlaybookRow;
  return mapPlaybookRow(saved);
}

export function updatePlaybookStatus(
  sqlite: Database.Database,
  id: number,
  status: CoachPlaybookStatus,
  driftNote?: string | null
): CoachPlaybookEntryDTO | null {
  const ts = nowUnix();
  const res =
    driftNote === undefined
      ? sqlite
          .prepare(
            `UPDATE coach_playbook
             SET status = ?,
                 updated_at = ?
             WHERE id = ?`
          )
          .run(status, ts, id)
      : sqlite
          .prepare(
            `UPDATE coach_playbook
             SET status = ?,
                 drift_note = ?,
                 updated_at = ?
             WHERE id = ?`
          )
          .run(status, driftNote, ts, id);
  if (res.changes === 0) return null;
  const row = sqlite
    .prepare('SELECT * FROM coach_playbook WHERE id = ? LIMIT 1')
    .get(id) as PlaybookRow | undefined;
  return row ? mapPlaybookRow(row) : null;
}

export function createExecutableHypothesis(
  sqlite: Database.Database,
  input: {
    title: string;
    domain: string;
    text: string;
    metrics: string[];
    rule: CoachHypothesisRuleDTO;
    createdRunId?: number;
    source?: string;
    evalResult?: CoachHypothesisEvalDTO | null;
    nowEpochSec?: number;
  }
): number {
  const ts = input.nowEpochSec ?? nowUnix();
  const res = sqlite
    .prepare(
      `INSERT INTO coach_hypotheses
         (text, metrics_json, status, created_run_id, evidence, title, domain, rule_json, eval_json, source, created_at, updated_at)
       VALUES (?, ?, 'open', ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .run(
      input.text,
      JSON.stringify(input.metrics),
      input.createdRunId ?? 0,
      input.evalResult?.summary ?? null,
      input.title,
      input.domain,
      JSON.stringify(input.rule),
      input.evalResult ? JSON.stringify(input.evalResult) : null,
      input.source ?? 'agent',
      ts,
      ts
    );
  return Number(res.lastInsertRowid);
}

export function encodeFloat32Blob(vec: number[]): Buffer {
  const f32 = new Float32Array(vec.length);
  for (let i = 0; i < vec.length; i += 1) {
    f32[i] = vec[i]!;
  }
  return Buffer.from(f32.buffer, f32.byteOffset, f32.byteLength);
}

function bufferToFloat32View(buf: Buffer): Float32Array {
  const count = Math.floor(buf.byteLength / 4);
  if (count === 0) return new Float32Array(0);
  const aligned = buf.byteOffset % 4 === 0 ? buf : Buffer.from(buf);
  return new Float32Array(aligned.buffer, aligned.byteOffset, count);
}

export function decodeFloat32Blob(buf: Buffer): number[] {
  const view = bufferToFloat32View(buf);
  return view.length === 0 ? [] : Array.from(view);
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i += 1) {
    const va = a[i]!;
    const vb = b[i]!;
    dot += va * vb;
    normA += va * va;
    normB += vb * vb;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom <= 1e-12) return 0;
  return dot / denom;
}

export function upsertEmbeddingDoc(
  sqlite: Database.Database,
  doc: {
    docKey: string;
    docType: CoachEmbeddingDocType;
    dateIso: string;
    title: string;
    contentText: string;
    metadata?: Record<string, unknown>;
    embedding: number[];
    model: string;
  }
): void {
  const ts = nowUnix();
  const blob = encodeFloat32Blob(doc.embedding);
  sqlite
    .prepare(
      `INSERT INTO coach_embeddings
         (doc_key, doc_type, date_iso, title, content_text, metadata_json, embedding_blob, model, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(doc_key) DO UPDATE SET
         doc_type = excluded.doc_type,
         date_iso = excluded.date_iso,
         title = excluded.title,
         content_text = excluded.content_text,
         metadata_json = excluded.metadata_json,
         embedding_blob = excluded.embedding_blob,
         model = excluded.model,
         updated_at = excluded.updated_at`
    )
    .run(
      doc.docKey,
      doc.docType,
      doc.dateIso,
      doc.title,
      doc.contentText,
      JSON.stringify(doc.metadata ?? {}),
      blob,
      doc.model,
      ts
    );
}

export interface EmbeddingSearchHit {
  docKey: string;
  docType: CoachEmbeddingDocType;
  dateIso: string;
  title: string;
  contentText: string;
  metadata: Record<string, unknown>;
  score: number;
}

export function searchEmbeddingDocs(
  sqlite: Database.Database,
  queryVec: number[],
  opts: {
    docTypes?: CoachEmbeddingDocType[];
    limit?: number;
    minScore?: number;
    excludeDateIso?: string;
    maxDateIso?: string;
    model?: string;
  } = {}
): EmbeddingSearchHit[] {
  if (queryVec.length === 0) return [];
  const limit = opts.limit ?? 5;
  const minScore = opts.minScore ?? 0.25;

  const conditions: string[] = [];
  const sqlParams: unknown[] = [];
  if (opts.docTypes && opts.docTypes.length > 0) {
    const placeholders = opts.docTypes.map(() => '?').join(',');
    conditions.push(`doc_type IN (${placeholders})`);
    sqlParams.push(...opts.docTypes);
  }
  if (opts.model) {
    conditions.push('model = ?');
    sqlParams.push(opts.model);
  }
  if (opts.excludeDateIso) {
    conditions.push('date_iso != ?');
    sqlParams.push(opts.excludeDateIso);
  }
  if (opts.maxDateIso) {
    conditions.push('date_iso <= ?');
    sqlParams.push(opts.maxDateIso);
  }
  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const rows = sqlite
    .prepare(
      `SELECT doc_key, doc_type, date_iso, title, content_text, metadata_json, embedding_blob
       FROM coach_embeddings ${whereSql}`
    )
    .all(...sqlParams) as EmbeddingSearchRow[];

  const hits: EmbeddingSearchHit[] = [];
  for (const row of rows) {
    const vec = bufferToFloat32View(row.embedding_blob);
    if (vec.length !== queryVec.length) continue;
    const score = cosineSimilarity(queryVec, vec);
    if (score >= minScore) {
      hits.push({
        docKey: row.doc_key,
        docType: row.doc_type as CoachEmbeddingDocType,
        dateIso: row.date_iso,
        title: row.title,
        contentText: row.content_text,
        metadata: safeParse<Record<string, unknown>>(row.metadata_json, {}),
        score: Math.round(score * 1000) / 1000,
      });
    }
  }

  return hits.sort((a, b) => b.score - a.score).slice(0, limit);
}
