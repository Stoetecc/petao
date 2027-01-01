import type Database from 'better-sqlite3';
import type { CoachOutputDTO } from '../../../shared/types.js';
import { getMondayOfWeekIso, mean, round1, type HealthDailyRow, type WorkoutLogRow } from '../analytics/health-features.js';
import { shiftDateIso } from '../../utils/time.js';
import type { LlmClient } from '../llm-client.js';
import {
  searchEmbeddingDocs,
  upsertEmbeddingDoc,
  type EmbeddingSearchHit,
} from './playbook-store.js';

interface CandidateDoc {
  docKey: string;
  docType: 'week_episode' | 'workout_note' | 'body_note' | 'liked_run';
  dateIso: string;
  title: string;
  contentText: string;
  metadata: Record<string, unknown>;
}

export class EpisodeMemoryService {
  constructor(
    private readonly sqlite: Database.Database,
    private readonly llm: LlmClient,
    private readonly getEmbeddingModel: () => string
  ) {}

  private buildCandidateDocs(params: {
    dailyLogs: HealthDailyRow[];
    workouts: WorkoutLogRow[];
    rangeEnd: string;
  }): CandidateDoc[] {
    const docs: CandidateDoc[] = [];
    const currentMonday = getMondayOfWeekIso(params.rangeEnd);
    const firstMonday = shiftDateIso(currentMonday, -15 * 7);

    // 1. Weekly episodes (last 16 weeks)
    const weekBuckets = new Map<
      string,
      {
        steps: number[];
        sleepMin: number[];
        hrv: number[];
        rhr: number[];
        workouts: number;
        sets: number;
        prs: number;
        climbSessions: number;
        climbRoutesCompleted: number;
        climbBestLabel: string | null;
        climbBestScore: number;
        outdoorKm: number;
        elevationGainM: number;
        places: Set<string>;
        names: string[];
      }
    >();

    for (const d of params.dailyLogs) {
      if (d.dateIso < firstMonday || d.dateIso > params.rangeEnd) continue;
      const mon = getMondayOfWeekIso(d.dateIso);
      const b = weekBuckets.get(mon) ?? {
        steps: [],
        sleepMin: [],
        hrv: [],
        rhr: [],
        workouts: 0,
        sets: 0,
        prs: 0,
        climbSessions: 0,
        climbRoutesCompleted: 0,
        climbBestLabel: null,
        climbBestScore: 0,
        outdoorKm: 0,
        elevationGainM: 0,
        places: new Set<string>(),
        names: [],
      };
      if (d.steps != null) b.steps.push(d.steps);
      if (d.sleepMinutes != null) b.sleepMin.push(d.sleepMinutes);
      if (d.hrvMs != null) b.hrv.push(d.hrvMs);
      if (d.restingHrBpm != null) b.rhr.push(d.restingHrBpm);
      weekBuckets.set(mon, b);
    }

    for (const w of params.workouts) {
      if (w.dateIso < firstMonday || w.dateIso > params.rangeEnd) continue;
      const mon = getMondayOfWeekIso(w.dateIso);
      const b = weekBuckets.get(mon) ?? {
        steps: [],
        sleepMin: [],
        hrv: [],
        rhr: [],
        workouts: 0,
        sets: 0,
        prs: 0,
        climbSessions: 0,
        climbRoutesCompleted: 0,
        climbBestLabel: null,
        climbBestScore: 0,
        outdoorKm: 0,
        elevationGainM: 0,
        places: new Set<string>(),
        names: [],
      };
      b.workouts += 1;
      const eff = w.sets.filter((s) => s.isCompleted && s.setType !== 'warmup');
      const routes = w.climbingRoutes ?? [];
      const completedRoutes = routes.filter((r) => r.isCompleted);
      b.sets += eff.length;
      b.prs += eff.filter((s) => s.isPr).length + completedRoutes.filter((r) => r.isPr).length;
      if (w.activityKind === 'indoor_climbing' || routes.length > 0) {
        b.climbSessions += 1;
        b.climbRoutesCompleted += completedRoutes.length;
        for (const r of completedRoutes.length > 0 ? completedRoutes : routes) {
          if (r.gradeScore >= b.climbBestScore) {
            b.climbBestScore = r.gradeScore;
            b.climbBestLabel = r.shortBadge;
          }
        }
      }
      const isOutdoorOrCardio =
        w.activityKind !== 'strength' &&
        w.activityKind !== 'indoor_climbing' &&
        routes.length === 0 &&
        eff.length === 0;
      if (isOutdoorOrCardio) {
        if (w.distanceMeters != null && w.distanceMeters > 0) {
          b.outdoorKm += w.distanceMeters / 1000;
        }
        if (w.elevationGainMeters != null && w.elevationGainMeters > 0) {
          b.elevationGainM += w.elevationGainMeters;
        }
        const trimmedPlace = w.routePlaceLabel?.trim();
        if (trimmedPlace && b.places.size < 3) {
          b.places.add(trimmedPlace.slice(0, 60));
        }
      }
      if (b.names.length < 4 && w.name) b.names.push(w.name);
      weekBuckets.set(mon, b);
    }

    for (const [mon, b] of weekBuckets.entries()) {
      const avgSteps = b.steps.length > 0 ? Math.round(mean(b.steps)!) : null;
      const avgSleep = b.sleepMin.length > 0 ? Math.round(mean(b.sleepMin)!) : null;
      const avgHrv = b.hrv.length > 0 ? round1(mean(b.hrv)!) : null;
      const avgRhr = b.rhr.length > 0 ? round1(mean(b.rhr)!) : null;
      const parts = [
        `Semana ${mon}:`,
        avgSteps != null ? `${avgSteps} pasos/d` : null,
        avgSleep != null ? `sueño ${avgSleep} min/noche` : null,
        avgHrv != null ? `HRV ${avgHrv} ms` : null,
        avgRhr != null ? `FC rep ${avgRhr} ppm` : null,
        `${b.workouts} sesiones (${b.sets} series, ${b.prs} PRs)`,
        b.climbSessions > 0
          ? `escalada: ${b.climbSessions} ses.${b.climbRoutesCompleted > 0 ? ` (${b.climbRoutesCompleted} rutas${b.climbBestLabel ? `, máx ${b.climbBestLabel}` : ''})` : ''}`
          : null,
        b.outdoorKm >= 0.5
          ? `cardio/rutas: ${round1(b.outdoorKm)} km${b.elevationGainM >= 20 ? ` (+${Math.round(b.elevationGainM)} m)` : ''}${b.places.size > 0 ? ` en ${[...b.places].join(', ')}` : ''}`
          : null,
        b.names.length > 0 ? `rutinas: ${b.names.join(', ')}` : null,
      ].filter(Boolean);
      docs.push({
        docKey: `week:${mon}`,
        docType: 'week_episode',
        dateIso: mon,
        title: `Episodio semanal ${mon}`,
        contentText: parts.join(' · '),
        metadata: {
          workouts: b.workouts,
          sets: b.sets,
          prs: b.prs,
          avgHrv,
          avgSleep,
          avgSteps,
        },
      });
    }

    // 2. Workout notes
    const wNoteRows = this.sqlite
      .prepare(
        `SELECT id, date_iso, name, notes
         FROM fitness_workouts
         WHERE notes IS NOT NULL AND TRIM(notes) != '' AND date_iso <= ?
         ORDER BY date_iso DESC
         LIMIT 60`
      )
      .all(params.rangeEnd) as Array<{ id: number; date_iso: string; name: string; notes: string }>;
    for (const w of wNoteRows) {
      docs.push({
        docKey: `workout:${w.id}`,
        docType: 'workout_note',
        dateIso: w.date_iso,
        title: `Nota entreno ${w.date_iso} (${w.name})`,
        contentText: `${w.date_iso} ${w.name}: ${w.notes.trim()}`,
        metadata: { workoutId: w.id, name: w.name },
      });
    }

    // 3. Body metric notes
    const bNoteRows = this.sqlite
      .prepare(
        `SELECT id, date_iso, weight_kg, notes
         FROM body_metrics
         WHERE notes IS NOT NULL AND TRIM(notes) != '' AND date_iso <= ?
         ORDER BY date_iso DESC
         LIMIT 40`
      )
      .all(params.rangeEnd) as Array<{ id: number; date_iso: string; weight_kg: number | null; notes: string }>;
    for (const b of bNoteRows) {
      docs.push({
        docKey: `body:${b.id}`,
        docType: 'body_note',
        dateIso: b.date_iso,
        title: `Nota corporal ${b.date_iso}`,
        contentText: `${b.date_iso}${b.weight_kg != null ? ` (${b.weight_kg} kg)` : ''}: ${b.notes.trim()}`,
        metadata: { bodyId: b.id, weightKg: b.weight_kg },
      });
    }

    // 4. Positively rated final coach reports
    const likedRows = this.sqlite
      .prepare(
        `SELECT id, period, range_start, output_json
         FROM coach_runs
         WHERE rating = 1 AND status = 'done' AND edition IN ('final', 'morning') AND kind = 'report' AND output_json IS NOT NULL
           AND range_start <= ?
         ORDER BY updated_at DESC
         LIMIT 20`
      )
      .all(params.rangeEnd) as Array<{ id: number; period: string; range_start: string; output_json: string }>;
    for (const r of likedRows) {
      try {
        const out = JSON.parse(r.output_json) as CoachOutputDTO;
        if (!out.titular) continue;
        docs.push({
          docKey: `liked:${r.id}`,
          docType: 'liked_run',
          dateIso: r.range_start,
          title: `Informe 👍 (${r.period} ${r.range_start})`,
          contentText: `${out.titular}. ${out.resumen}`,
          metadata: { runId: r.id, period: r.period },
        });
      } catch {
        // Ignore malformed historical JSON
      }
    }

    return docs;
  }

  async syncIndex(params: {
    dailyLogs: HealthDailyRow[];
    workouts: WorkoutLogRow[];
    rangeEnd: string;
  }): Promise<{ indexed: number; skipped: number; error?: string }> {
    const model = this.getEmbeddingModel();
    if (!model) return { indexed: 0, skipped: 0 };

    const candidates = this.buildCandidateDocs(params);
    const candidateKeys = new Set(candidates.map((d) => d.docKey));

    const existingRows = this.sqlite
      .prepare('SELECT doc_key, content_text, model, date_iso FROM coach_embeddings')
      .all() as Array<{ doc_key: string; content_text: string; model: string; date_iso: string }>;

    // Solo purgar claves obsoletas hasta rangeEnd para no borrar embeddings recientes al regenerar un informe histórico
    const staleKeys = existingRows
      .filter((r) => r.date_iso <= params.rangeEnd && !candidateKeys.has(r.doc_key))
      .map((r) => r.doc_key);
    if (staleKeys.length > 0) {
      const delStmt = this.sqlite.prepare('DELETE FROM coach_embeddings WHERE doc_key = ?');
      this.sqlite.transaction(() => {
        for (const key of staleKeys) {
          delStmt.run(key);
        }
      })();
    }

    if (candidates.length === 0) return { indexed: 0, skipped: 0 };

    const existingMap = new Map(existingRows.map((r) => [r.doc_key, r]));

    const toEmbed = candidates.filter((doc) => {
      const prev = existingMap.get(doc.docKey);
      return !prev || prev.content_text !== doc.contentText || prev.model !== model;
    });

    const skipped = candidates.length - toEmbed.length;
    if (toEmbed.length === 0) return { indexed: 0, skipped };

    let indexed = 0;
    try {
      for (let i = 0; i < toEmbed.length; i += 16) {
        const batch = toEmbed.slice(i, i + 16);
        const vectors = await this.llm.embed(
          model,
          batch.map((d) => d.contentText),
          90_000
        );
        for (let j = 0; j < batch.length; j += 1) {
          const vec = vectors[j];
          if (!vec || vec.length === 0) continue;
          const doc = batch[j]!;
          upsertEmbeddingDoc(this.sqlite, {
            docKey: doc.docKey,
            docType: doc.docType,
            dateIso: doc.dateIso,
            title: doc.title,
            contentText: doc.contentText,
            metadata: doc.metadata,
            embedding: vec,
            model,
          });
          indexed += 1;
        }
      }
      return { indexed, skipped };
    } catch (err) {
      return {
        indexed,
        skipped,
        error: err instanceof Error ? err.message : 'Error generando embeddings',
      };
    }
  }

  async searchSimilar(
    queryText: string,
    opts: {
      docTypes?: CandidateDoc['docType'][];
      limit?: number;
      minScore?: number;
      excludeDateIso?: string;
      maxDateIso?: string;
    } = {}
  ): Promise<EmbeddingSearchHit[]> {
    const model = this.getEmbeddingModel();
    if (!model || !queryText.trim()) return [];
    try {
      const vecs = await this.llm.embed(model, [queryText.trim()], 15_000);
      const queryVec = vecs[0];
      if (!queryVec || queryVec.length === 0) return [];
      return searchEmbeddingDocs(this.sqlite, queryVec, { ...opts, model });
    } catch {
      return [];
    }
  }

  getLikedExamples(limit = 2): Array<{ period: string; rangeStart: string; titular: string; resumen: string }> {
    const rows = this.sqlite
      .prepare(
        `SELECT period, range_start, output_json
         FROM coach_runs
         WHERE rating = 1 AND status = 'done' AND edition IN ('final', 'morning') AND kind = 'report' AND output_json IS NOT NULL
         ORDER BY updated_at DESC
         LIMIT ?`
      )
      .all(limit) as Array<{ period: string; range_start: string; output_json: string }>;

    const out: Array<{ period: string; rangeStart: string; titular: string; resumen: string }> = [];
    for (const r of rows) {
      try {
        const parsed = JSON.parse(r.output_json) as CoachOutputDTO;
        if (parsed.titular && parsed.resumen) {
          out.push({
            period: r.period,
            rangeStart: r.range_start,
            titular: parsed.titular,
            resumen: parsed.resumen,
          });
        }
      } catch {
        // Ignore malformed row
      }
    }
    return out;
  }
}
