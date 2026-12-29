import type Database from 'better-sqlite3';
import { nowUnix } from '../../utils/time.js';
import { SETTING_KEYS, type SettingsService } from '../settings.js';
import {
  HEVY_API_BASE_URL,
  HevyApiError,
  REQUEST_TIMEOUT_MS,
} from './matching.js';

export interface HevyClientDeps {
  sqlite: Database.Database;
  settings: SettingsService;
  fetchImpl: typeof fetch;
}

export function resolveApiKey(settings: SettingsService, overrideKey?: string | null): string {
    const candidate = overrideKey !== undefined ? (overrideKey ?? '').trim() : '';
    if (candidate) return candidate;
    return settings.getInternal().hevyApiKey;
  }

export async function requestHevyJson<T>(
    fetchImpl: typeof fetch,
    apiKey: string,
    endpointPath: string,
    init: RequestInit = {}
  ): Promise<T> {
    if (!apiKey) {
      throw new HevyApiError('Configura primero tu API key de Hevy', 400);
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
    try {
      const headers = new Headers(init.headers);
      headers.set('api-key', apiKey);
      if (init.body !== undefined && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }

      const res = await fetchImpl(`${HEVY_API_BASE_URL}${endpointPath}`, {
        ...init,
        headers,
        signal: controller.signal,
      });

      const rawText = await res.text();
      let parsed: unknown = null;
      if (rawText) {
        try {
          parsed = JSON.parse(rawText);
        } catch {
          parsed = res.ok ? rawText.trim() : null;
        }
      }

      if (!res.ok) {
        if (res.status === 401 || res.status === 403) {
          const detail =
            parsed && typeof parsed === 'object' && 'message' in parsed
              ? String((parsed as { message: unknown }).message)
              : null;
          throw new HevyApiError(
            detail || 'API key de Hevy inválida o la cuenta no tiene Hevy Pro activo',
            res.status
          );
        }
        if (res.status === 429) {
          throw new HevyApiError(
            'Hevy alcanzó temporalmente el límite de peticiones (429). Inténtalo en unos minutos.',
            429
          );
        }
        const errMsg =
          parsed && typeof parsed === 'object'
            ? ('error' in parsed && typeof (parsed as { error: unknown }).error === 'string'
                ? (parsed as { error: string }).error
                : 'message' in parsed && typeof (parsed as { message: unknown }).message === 'string'
                  ? (parsed as { message: string }).message
                  : `Error HTTP ${res.status} en Hevy`)
            : `Error HTTP ${res.status} en Hevy`;
        throw new HevyApiError(errMsg, res.status);
      }

      return parsed as T;
    } catch (err) {
      if (err instanceof HevyApiError) throw err;
      if (err instanceof Error && err.name === 'AbortError') {
        throw new HevyApiError('Tiempo de espera agotado al conectar con Hevy', 504);
      }
      throw new HevyApiError(
        err instanceof Error ? err.message : 'Error de red conectando con Hevy',
        502
      );
    } finally {
      clearTimeout(timer);
    }
  }


export async function fetchAndCacheAllTemplates(
  deps: HevyClientDeps,
  apiKey: string
): Promise<void> {
    const collected: Array<{
      id: string;
      title: string;
      type: string;
      primary_muscle_group: string;
      secondary_muscle_groups: string[];
      equipment: string;
      is_custom: boolean;
      thumbnail_url: string | null;
    }> = [];

    let page = 1;
    let pageCount = 1;
    do {
      const pageRes = await requestHevyJson<{
        page?: number;
        page_count?: number;
        exercise_templates?: Array<{
          id: string;
          title: string;
          type: string;
          primary_muscle_group: string;
          secondary_muscle_groups?: string[];
          equipment?: string;
          is_custom?: boolean;
          thumbnail_url?: string | null;
        }>;
      }>(deps.fetchImpl, apiKey, `/v1/exercise_templates?page=${page}&pageSize=100`);

      pageCount = Math.min(50, Math.max(1, pageRes.page_count ?? 1));
      for (const item of pageRes.exercise_templates ?? []) {
        if (!item?.id || !item?.title) continue;
        collected.push({
          id: String(item.id),
          title: item.title,
          type: item.type || 'weight_reps',
          primary_muscle_group: item.primary_muscle_group || 'other',
          secondary_muscle_groups: Array.isArray(item.secondary_muscle_groups)
            ? item.secondary_muscle_groups
            : [],
          equipment: item.equipment || 'other',
          is_custom: Boolean(item.is_custom),
          thumbnail_url: item.thumbnail_url ?? null,
        });
      }
      page += 1;
    } while (page <= pageCount);

    const ts = nowUnix();
    const upsertStmt = deps.sqlite.prepare(
      `INSERT INTO hevy_exercise_templates (
         id, title, type, primary_muscle_group, secondary_muscles_json,
         equipment, is_custom, thumbnail_url, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         title = excluded.title,
         type = excluded.type,
         primary_muscle_group = excluded.primary_muscle_group,
         secondary_muscles_json = excluded.secondary_muscles_json,
         equipment = excluded.equipment,
         is_custom = excluded.is_custom,
         thumbnail_url = excluded.thumbnail_url,
         updated_at = excluded.updated_at`
    );

    deps.sqlite.transaction(() => {
      for (const tpl of collected) {
        upsertStmt.run(
          tpl.id,
          tpl.title,
          tpl.type,
          tpl.primary_muscle_group,
          JSON.stringify(tpl.secondary_muscle_groups),
          tpl.equipment,
          tpl.is_custom ? 1 : 0,
          tpl.thumbnail_url,
          ts
        );
      }
      if (collected.length > 0) {
        const remoteIds = new Set(collected.map((t) => t.id));
        const localCustoms = deps.sqlite
          .prepare('SELECT id FROM hevy_exercise_templates WHERE is_custom = 1')
          .all() as Array<{ id: string }>;
        const delStmt = deps.sqlite.prepare('DELETE FROM hevy_exercise_templates WHERE id = ?');
        const delMapStmt = deps.sqlite.prepare(
          'DELETE FROM hevy_exercise_mappings WHERE hevy_template_id = ?'
        );
        for (const lc of localCustoms) {
          if (!remoteIds.has(lc.id)) {
            delMapStmt.run(lc.id);
            delStmt.run(lc.id);
          }
        }
      }
    })();
  }

  /**
   * Comprueba la conexión con Hevy, guarda los metadatos de la cuenta y sincroniza las plantillas.
   */

export function extractCreatedTemplateId(res: unknown): string | null {
    if (typeof res === 'string') {
      const clean = res.trim();
      return clean || null;
    }
    if (typeof res === 'number' && Number.isFinite(res)) {
      return String(res);
    }
    if (res && typeof res === 'object') {
      const obj = res as Record<string, unknown>;
      for (const candidate of [
        obj.id,
        (obj.exercise_template as Record<string, unknown> | undefined)?.id,
        (obj.data as Record<string, unknown> | undefined)?.id,
      ]) {
        if (typeof candidate === 'string' && candidate.trim()) return candidate.trim();
        if (typeof candidate === 'number' && Number.isFinite(candidate)) return String(candidate);
      }
    }
    return null;
  }


export function extractHevyWorkoutId(data: unknown, fallbackId: string | null): string | null {
    if (data && typeof data === 'object') {
      const obj = data as Record<string, unknown>;
      if (Array.isArray(obj.workout) && obj.workout[0] && typeof obj.workout[0] === 'object') {
        const id = (obj.workout[0] as Record<string, unknown>).id;
        if (typeof id === 'string' && id) return id;
      }
      if (obj.workout && typeof obj.workout === 'object' && !Array.isArray(obj.workout)) {
        const id = (obj.workout as Record<string, unknown>).id;
        if (typeof id === 'string' && id) return id;
      }
      if (typeof obj.id === 'string' && obj.id) return obj.id;
    }
    return fallbackId;
  }

