import type Database from 'better-sqlite3';
import type {
  ExerciseEquipment,
  FitnessRoutineDTO,
  HevyRoutineSyncResultDTO,
} from '../../../shared/types.js';
import { nowUnix } from '../../utils/time.js';
import type { FitnessService } from '../fitness.js';
import { SETTING_KEYS, type SettingsService } from '../settings.js';
import { HevyApiError, type HevyMappingRow } from './matching.js';
import { resolveApiKey, requestHevyJson } from './client.js';
import { loadMappingLookup, resolveSetMapping } from './catalog.js';

export interface HevyRoutineSyncDeps {
  sqlite: Database.Database;
  settings: SettingsService;
  fitnessService: FitnessService;
  fetchImpl: typeof fetch;
}

export async function ensurePetaoRoutineFolder(deps: HevyRoutineSyncDeps, apiKey: string): Promise<number | null> {
    const savedIdRaw = deps.settings.getRaw(SETTING_KEYS.HEVY_ROUTINE_FOLDER_ID);
    const savedId = savedIdRaw ? Number(savedIdRaw) : NaN;

    const folders: Array<{ id: number; title: string }> = [];
    let page = 1;
    let pageCount = 1;
    do {
      const foldersRes = await requestHevyJson<{
        page?: number;
        page_count?: number;
        routine_folders?: Array<{ id: number; title: string }>;
      }>(deps.fetchImpl, apiKey, `/v1/routine_folders?page=${page}&pageSize=50`);
      pageCount = Math.min(20, Math.max(1, foldersRes.page_count ?? 1));
      for (const f of foldersRes.routine_folders ?? []) {
        if (f && typeof f.id === 'number' && typeof f.title === 'string') {
          folders.push(f);
        }
      }
      page += 1;
    } while (page <= pageCount);
    if (Number.isInteger(savedId) && folders.some((f) => f.id === savedId)) {
      return savedId;
    }

    const byTitle = folders.find((f) => f.title.trim().toLowerCase() === 'petao');
    if (byTitle) {
      deps.settings.setRaw(SETTING_KEYS.HEVY_ROUTINE_FOLDER_ID, String(byTitle.id));
      return byTitle.id;
    }

    const created = await requestHevyJson<{ id?: number; routine_folder?: { id?: number } }>(deps.fetchImpl, apiKey,
      '/v1/routine_folders',
      {
        method: 'POST',
        body: JSON.stringify({ routine_folder: { title: 'Petao' } }),
      }
    );
    const newId = created?.id ?? created?.routine_folder?.id ?? null;
    if (typeof newId === 'number' && Number.isInteger(newId)) {
      deps.settings.setRaw(SETTING_KEYS.HEVY_ROUTINE_FOLDER_ID, String(newId));
      return newId;
    }
    return null;
  }

export function resolveRoutineItemMapping(
    byPair: ReadonlyMap<string, { hevyTemplateId: string; templateType: string }>,
    exerciseId: number,
    equipment: ExerciseEquipment | null
  ): { hevyTemplateId: string; templateType: string } | null {
    const direct = resolveSetMapping(byPair, exerciseId, equipment);
    if (direct) return direct;
    // Si la rutina apunta a un ejercicio genérico (equipment = null), reutilizar el primer mapeo del ejercicio
    for (const [key, val] of byPair.entries()) {
      if (key.startsWith(`${exerciseId}::`)) {
        return val;
      }
    }
    return null;
  }

export async function syncRoutines(deps: HevyRoutineSyncDeps): Promise<HevyRoutineSyncResultDTO> {
    const apiKey = resolveApiKey(deps.settings, );
    if (!apiKey) {
      throw new HevyApiError('Configura primero tu API key de Hevy', 400);
    }

    const folderId = await ensurePetaoRoutineFolder(deps, apiKey);
    const routines: FitnessRoutineDTO[] = deps.fitnessService.listRoutines(false);
    const { byPair } = loadMappingLookup(deps.sqlite);

    const result: HevyRoutineSyncResultDTO = {
      folderId,
      total: routines.length,
      synced: 0,
      skippedUnmapped: 0,
      errors: 0,
      items: [],
    };

    for (const routine of routines) {
      if (routine.items.length === 0) continue;
      const missing: string[] = [];
      const exercisesPayload: Array<{
        exercise_template_id: string;
        superset_id: null;
        rest_seconds: null;
        sets: Array<{
          type: 'normal';
          weight_kg: null;
          reps: number;
          rep_range: { start: number; end: number } | null;
          distance_meters: null;
          duration_seconds: null;
          custom_metric: null;
        }>;
      }> = [];

      for (const item of routine.items) {
        const mapped = resolveRoutineItemMapping(byPair, item.exerciseId, item.equipment);
        if (!mapped) {
          missing.push(item.exerciseName);
          continue;
        }
        const setsCount = Math.max(1, item.targetSets);
        const repStart = Math.max(1, item.targetRepsMin);
        const repEnd = item.targetRepsMax && item.targetRepsMax >= repStart ? item.targetRepsMax : null;
        const sets = Array.from({ length: setsCount }, () => ({
          type: 'normal' as const,
          weight_kg: null,
          reps: repStart,
          rep_range: repEnd ? { start: repStart, end: repEnd } : null,
          distance_meters: null,
          duration_seconds: null,
          custom_metric: null,
        }));
        exercisesPayload.push({
          exercise_template_id: mapped.hevyTemplateId,
          superset_id: null,
          rest_seconds: null,
          sets,
        });
      }

      if (missing.length > 0) {
        result.skippedUnmapped += 1;
        result.items.push({
          routineId: routine.id,
          name: routine.name,
          status: 'skipped_unmapped',
          hevyRoutineId: null,
          missingExercises: missing,
          error: null,
        });
        continue;
      }

      const existing = deps.sqlite
        .prepare('SELECT hevy_routine_id FROM hevy_routine_syncs WHERE routine_id = ?')
        .get(routine.id) as { hevy_routine_id: string } | undefined;

      try {
        const createInHevy = () =>
          requestHevyJson<{ routine?: { id?: string } }>(deps.fetchImpl, apiKey, '/v1/routines', {
            method: 'POST',
            body: JSON.stringify({
              routine: {
                title: routine.name,
                folder_id: folderId,
                notes: '',
                exercises: exercisesPayload,
              },
            }),
          });

        let resData: { routine?: { id?: string } };
        let fallbackCreated = false;
        if (existing?.hevy_routine_id) {
          try {
            resData = await requestHevyJson<{ routine?: { id?: string } }>(deps.fetchImpl, apiKey,
              `/v1/routines/${encodeURIComponent(existing.hevy_routine_id)}`,
              {
                method: 'PUT',
                body: JSON.stringify({
                  routine: {
                    title: routine.name,
                    notes: '',
                    exercises: exercisesPayload,
                  },
                }),
              }
            );
          } catch (putErr) {
            if (putErr instanceof HevyApiError && putErr.statusCode === 404) {
              // Si la rutina fue borrada manualmente en Hevy, recrearla con POST en vez de fallar
              resData = await createInHevy();
              fallbackCreated = true;
            } else {
              throw putErr;
            }
          }
        } else {
          resData = await createInHevy();
        }
        const hevyRoutineId =
          resData?.routine?.id ?? (fallbackCreated ? '' : (existing?.hevy_routine_id ?? ''));
        const ts = nowUnix();
        if (hevyRoutineId) {
          deps.sqlite
            .prepare(
              `INSERT INTO hevy_routine_syncs (routine_id, hevy_routine_id, hevy_folder_id, synced_at, updated_at)
               VALUES (?, ?, ?, ?, ?)
               ON CONFLICT(routine_id) DO UPDATE SET
                 hevy_routine_id = excluded.hevy_routine_id,
                 hevy_folder_id = excluded.hevy_folder_id,
                 synced_at = excluded.synced_at,
                 updated_at = excluded.updated_at`
            )
            .run(routine.id, hevyRoutineId, folderId, ts, ts);
        }
        result.synced += 1;
        result.items.push({
          routineId: routine.id,
          name: routine.name,
          status: 'synced',
          hevyRoutineId: hevyRoutineId || null,
          missingExercises: [],
          error: null,
        });
      } catch (err) {
        result.errors += 1;
        result.items.push({
          routineId: routine.id,
          name: routine.name,
          status: 'error',
          hevyRoutineId: null,
          missingExercises: [],
          error: err instanceof Error ? err.message : 'Error sincronizando rutina en Hevy',
        });
      }
    }

    return result;
  }
