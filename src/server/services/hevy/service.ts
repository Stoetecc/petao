import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessClimbingRouteDTO,
  FitnessRoutineDTO,
  FitnessWorkoutDTO,
  HevyMappingSuggestionDTO,
  HevyMappingTargetDTO,
  HevyRoutineSyncResultDTO,
  HevyStatusDTO,
  HevyTemplateDTO,
  HevyUnmappedExerciseDTO,
  HevyWorkoutSyncInfoDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../shared/types.js';
import { formatClimbingRouteLabel, NATURAL_CLIMB_LEVELS } from '../../../shared/climbing.js';
import {
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
  type createHevyCustomExerciseSchema,
} from '../../../shared/schemas.js';
import type { z } from 'zod';
import { nowUnix } from '../../utils/time.js';
import type { FitnessService } from '../fitness.js';
import { parseClimbingColorsJson } from '../fitness/climbing.js';
import { SETTING_KEYS, type SettingsService } from '../settings.js';
import type { TrazaMusicService } from '../traza-music.js';
import { formatHevyObsessionDescription, type RecentObsessionTrack } from '../workout-top-track.js';

import {
  ALLOWED_HEVY_RPE,
  CLIMBING_HEVY_OTHER_MUSCLES,
  CLIMBING_HEVY_PRIMARY_MUSCLE,
  formatClimbingHevyExerciseTitle,
  HEVY_API_BASE_URL,
  HevyApiError,
  isHevyEquipmentCategory,
  isHevyMuscleGroup,
  mapPetaoMusclesToHevy,
  normalizeFitnessText,
  REQUEST_TIMEOUT_MS,
  rirToHevyRpe,
  rowToTemplateDto,
  scoreTemplateMatch,
  translateEsFitnessText,
  type CreateCustomExerciseInput,
  type HevyMappingRow,
  type HevyTemplateRow,
  type HevyWorkoutSyncRow,
} from './matching.js';

export class HevyService {
  private readonly inFlightWorkouts = new Map<number, Promise<HevyWorkoutSyncInfoDTO | null>>();

  constructor(
    private readonly sqlite: Database.Database,
    private readonly settings: SettingsService,
    private readonly fitness: FitnessService,
    private readonly fetchImpl: typeof fetch = fetch,
    private readonly music?: Pick<TrazaMusicService, 'getRecentObsessionTrack'>
  ) {}

  isWorkoutSyncInFlight(workoutId: number): boolean {
    return this.inFlightWorkouts.has(workoutId);
  }

  isEnabled(): boolean {
    const s = this.settings.getInternal();
    return s.hevyEnabled && Boolean(s.hevyApiKey);
  }

  isAutoSyncEnabled(): boolean {
    const s = this.settings.getInternal();
    return s.hevyEnabled && s.hevyAutoSyncWorkouts && Boolean(s.hevyApiKey);
  }

  private resolveApiKey(overrideKey?: string | null): string {
    const candidate = overrideKey !== undefined ? (overrideKey ?? '').trim() : '';
    if (candidate) return candidate;
    return this.settings.getInternal().hevyApiKey;
  }

  private async requestJson<T>(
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

      const res = await this.fetchImpl(`${HEVY_API_BASE_URL}${endpointPath}`, {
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

  getStatus(): HevyStatusDTO {
    const s = this.settings.getInternal();
    const username = (this.settings.getRaw(SETTING_KEYS.HEVY_ACCOUNT_USERNAME) ?? '').trim();
    const url = (this.settings.getRaw(SETTING_KEYS.HEVY_ACCOUNT_URL) ?? '').trim();
    const isProRaw = this.settings.getRaw(SETTING_KEYS.HEVY_ACCOUNT_IS_PRO);

    const tplRow = this.sqlite
      .prepare('SELECT COUNT(*) AS c FROM hevy_exercise_templates')
      .get() as { c: number };

    const targets = this.listMappingTargets(false);
    const mappedTargetsCount = targets.filter((t) => t.mappedTemplate !== null).length;

    const syncCounts = this.sqlite
      .prepare('SELECT status, COUNT(*) AS c FROM hevy_workout_syncs GROUP BY status')
      .all() as Array<{ status: string; c: number }>;
    const countMap = new Map(syncCounts.map((r) => [r.status, r.c]));

    const eligibleRow = this.sqlite
      .prepare(
        `SELECT COUNT(*) AS c
         FROM fitness_workouts w
         WHERE EXISTS (
           SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id AND r.is_completed = 1
         ) OR (
           NOT EXISTS (SELECT 1 FROM fitness_climbing_routes r WHERE r.workout_id = w.id)
           AND EXISTS (SELECT 1 FROM fitness_workout_sets s WHERE s.workout_id = w.id AND s.is_completed = 1)
         )`
      )
      .get() as { c: number };

    return {
      enabled: s.hevyEnabled,
      apiKeyConfigured: Boolean(s.hevyApiKey),
      autoSyncWorkouts: s.hevyAutoSyncWorkouts,
      account: username
        ? {
            username,
            url,
            isPro: isProRaw === '1',
          }
        : null,
      remoteWorkoutCount: null,
      templatesCount: tplRow.c,
      mappedTargetsCount,
      totalTargetsCount: targets.length,
      syncedWorkoutsCount: countMap.get('synced') ?? 0,
      pendingMappingWorkoutsCount: countMap.get('pending_mapping') ?? 0,
      errorWorkoutsCount: countMap.get('error') ?? 0,
      eligibleWorkoutsCount: eligibleRow.c,
    };
  }

  private async fetchAndCacheAllTemplates(apiKey: string): Promise<void> {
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
      const pageRes = await this.requestJson<{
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
      }>(apiKey, `/v1/exercise_templates?page=${page}&pageSize=100`);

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
    const upsertStmt = this.sqlite.prepare(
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

    this.sqlite.transaction(() => {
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
        const localCustoms = this.sqlite
          .prepare('SELECT id FROM hevy_exercise_templates WHERE is_custom = 1')
          .all() as Array<{ id: string }>;
        const delStmt = this.sqlite.prepare('DELETE FROM hevy_exercise_templates WHERE id = ?');
        const delMapStmt = this.sqlite.prepare(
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
  async testAndSyncCatalog(overrides?: { hevyApiKey?: string | null }): Promise<HevyStatusDTO> {
    const apiKey = this.resolveApiKey(overrides?.hevyApiKey);
    const savedKey = this.settings.getInternal().hevyApiKey;
    const isUsingSavedKey = Boolean(apiKey && apiKey === savedKey);

    const userRes = await this.requestJson<{
      data?: {
        id?: string;
        username?: string;
        name?: string;
        url?: string;
        is_pro?: boolean;
      };
    }>(apiKey, '/v1/user/info');

    const accountData = userRes?.data;
    if (!accountData?.username) {
      throw new HevyApiError('Respuesta inesperada de /v1/user/info en Hevy', 502);
    }
    if (accountData.is_pro === false) {
      throw new HevyApiError('La cuenta de Hevy necesita suscripción Hevy Pro para usar la API', 403);
    }

    const countRes = await this.requestJson<{ workout_count?: number }>(
      apiKey,
      '/v1/workouts/count'
    );

    if (isUsingSavedKey || !savedKey) {
      await this.fetchAndCacheAllTemplates(apiKey);
      this.sqlite.transaction(() => {
        if (!savedKey && apiKey) {
          this.settings.setRaw(SETTING_KEYS.HEVY_API_KEY, apiKey);
        }
        this.settings.setRaw(SETTING_KEYS.HEVY_ACCOUNT_USERNAME, accountData.username ?? '');
        this.settings.setRaw(SETTING_KEYS.HEVY_ACCOUNT_URL, accountData.url ?? '');
        this.settings.setRaw(SETTING_KEYS.HEVY_ACCOUNT_IS_PRO, accountData.is_pro ? '1' : '0');
      })();
    }

    const status = this.getStatus();
    return {
      ...status,
      account: {
        username: accountData.username,
        url: accountData.url ?? '',
        isPro: Boolean(accountData.is_pro),
      },
      remoteWorkoutCount: typeof countRes?.workout_count === 'number' ? countRes.workout_count : null,
    };
  }

  listTemplates(query?: string, muscleGroup?: string): HevyTemplateDTO[] {
    const rows = this.sqlite
      .prepare(
        `SELECT id, title, type, primary_muscle_group, secondary_muscles_json,
                equipment, is_custom, thumbnail_url, updated_at
         FROM hevy_exercise_templates
         ORDER BY is_custom DESC, title ASC`
      )
      .all() as HevyTemplateRow[];

    const all = rows.map(rowToTemplateDto);
    const filteredByMuscle =
      muscleGroup && muscleGroup !== 'all'
        ? all.filter((t) => t.primaryMuscleGroup === muscleGroup)
        : all;

    const cleanQ = (query ?? '').trim();
    if (!cleanQ) {
      return filteredByMuscle.slice(0, 120);
    }

    const normQ = normalizeFitnessText(cleanQ);
    const esTokens = translateEsFitnessText(cleanQ);

    return filteredByMuscle
      .map((tpl) => {
        const titleNorm = normalizeFitnessText(tpl.title);
        let rank = 0;
        if (titleNorm === normQ) rank += 100;
        else if (titleNorm.includes(normQ)) rank += 40;
        for (const tok of esTokens) {
          if (titleNorm.includes(tok)) rank += 12;
        }
        return { tpl, rank };
      })
      .filter((x) => x.rank > 0)
      .sort((a, b) => b.rank - a.rank || a.tpl.title.localeCompare(b.tpl.title))
      .slice(0, 80)
      .map((x) => x.tpl);
  }

  listMappingTargets(includeSuggestions = true): HevyMappingTargetDTO[] {
    const exerciseRows = this.sqlite
      .prepare(
        `SELECT id, name, muscle_group, primary_subgroups_json, equipment, load_mode, archived
         FROM fitness_exercises
         ORDER BY name ASC`
      )
      .all() as Array<{
      id: number;
      name: string;
      muscle_group: string;
      primary_subgroups_json: string;
      equipment: string | null;
      load_mode: string;
      archived: number;
    }>;

    const exMap = new Map(exerciseRows.map((e) => [e.id, e]));

    const usedRows = this.sqlite
      .prepare(
        `SELECT s.exercise_id,
                COALESCE(s.equipment, e.equipment, '') AS equipment_key,
                COUNT(DISTINCT s.workout_id) AS workouts_count
         FROM fitness_workout_sets s
         JOIN fitness_exercises e ON e.id = s.exercise_id
         WHERE s.is_completed = 1
         GROUP BY s.exercise_id, COALESCE(s.equipment, e.equipment, '')`
      )
      .all() as Array<{ exercise_id: number; equipment_key: string; workouts_count: number }>;

    const usedByExercise = new Map<number, Array<{ equipmentKey: string; count: number }>>();
    for (const r of usedRows) {
      const arr = usedByExercise.get(r.exercise_id) ?? [];
      arr.push({ equipmentKey: r.equipment_key, count: r.workouts_count });
      usedByExercise.set(r.exercise_id, arr);
    }

    const mappingRows = this.sqlite
      .prepare('SELECT exercise_id, equipment_key, hevy_template_id, mapping_source FROM hevy_exercise_mappings')
      .all() as HevyMappingRow[];
    const mappingByPair = new Map<string, HevyMappingRow>();
    const mappingKeysByExercise = new Map<number, string[]>();
    for (const m of mappingRows) {
      mappingByPair.set(`${m.exercise_id}::${m.equipment_key}`, m);
      const list = mappingKeysByExercise.get(m.exercise_id) ?? [];
      list.push(m.equipment_key);
      mappingKeysByExercise.set(m.exercise_id, list);
    }

    const tplRows = this.sqlite
      .prepare(
        `SELECT id, title, type, primary_muscle_group, secondary_muscles_json,
                equipment, is_custom, thumbnail_url, updated_at
         FROM hevy_exercise_templates`
      )
      .all() as HevyTemplateRow[];
    const allTemplates = tplRows.map(rowToTemplateDto);
    const tplById = new Map(allTemplates.map((t) => [t.id, t]));

    const targetKeys = new Map<
      string,
      { exerciseId: number; equipmentKey: ExerciseEquipment | ''; usedInWorkoutsCount: number }
    >();

    for (const ex of exerciseRows) {
      const used = usedByExercise.get(ex.id) ?? [];
      const mappedKeys = mappingKeysByExercise.get(ex.id) ?? [];

      if (ex.archived === 1 && used.length === 0 && mappedKeys.length === 0) {
        continue;
      }

      if (used.length === 0 && mappedKeys.length === 0) {
        const defaultKey = (ex.equipment ?? '') as ExerciseEquipment | '';
        targetKeys.set(`${ex.id}::${defaultKey}`, {
          exerciseId: ex.id,
          equipmentKey: defaultKey,
          usedInWorkoutsCount: 0,
        });
        continue;
      }

      for (const u of used) {
        const k = `${ex.id}::${u.equipmentKey}`;
        targetKeys.set(k, {
          exerciseId: ex.id,
          equipmentKey: u.equipmentKey as ExerciseEquipment | '',
          usedInWorkoutsCount: u.count,
        });
      }

      for (const mk of mappedKeys) {
        const k = `${ex.id}::${mk}`;
        if (!targetKeys.has(k)) {
          targetKeys.set(k, {
            exerciseId: ex.id,
            equipmentKey: mk as ExerciseEquipment | '',
            usedInWorkoutsCount: 0,
          });
        }
      }
    }

    const targets: HevyMappingTargetDTO[] = [];
    for (const item of targetKeys.values()) {
      const ex = exMap.get(item.exerciseId);
      if (!ex) continue;

      let primarySubgroups: MuscleSubgroup[] = [];
      try {
        const parsed: unknown = JSON.parse(ex.primary_subgroups_json);
        if (Array.isArray(parsed)) {
          primarySubgroups = parsed.filter((x): x is MuscleSubgroup => typeof x === 'string');
        }
      } catch {
        primarySubgroups = [];
      }

      const effectiveEquipment = (
        item.equipmentKey !== '' ? item.equipmentKey : ex.equipment
      ) as ExerciseEquipment | null;

      const mapping = mappingByPair.get(`${item.exerciseId}::${item.equipmentKey}`) ?? null;
      const mappedTemplate = mapping ? (tplById.get(mapping.hevy_template_id) ?? null) : null;

      let suggestions: HevyMappingSuggestionDTO[] = [];
      if (includeSuggestions && !mappedTemplate && allTemplates.length > 0) {
        suggestions = allTemplates
          .map((tpl) => {
            const { score, reason } = scoreTemplateMatch(
              {
                exerciseName: ex.name,
                muscleGroup: ex.muscle_group as MuscleGroup,
                primarySubgroups,
                loadMode: (ex.load_mode || 'weight') as ExerciseLoadMode,
                effectiveEquipment,
              },
              tpl
            );
            return { template: tpl, score, reason };
          })
          .filter((s) => s.score >= 0.45)
          .sort((a, b) => b.score - a.score || a.template.title.localeCompare(b.template.title))
          .slice(0, 5);
      }

      const highConfidence = Boolean(suggestions[0] && suggestions[0].score >= 0.72);

      targets.push({
        exerciseId: ex.id,
        exerciseName: ex.name,
        muscleGroup: ex.muscle_group as MuscleGroup,
        primarySubgroups,
        loadMode: (ex.load_mode || 'weight') as ExerciseLoadMode,
        equipmentKey: item.equipmentKey,
        effectiveEquipment,
        mappedTemplate,
        mappingSource: mapping
          ? (mapping.mapping_source as 'manual' | 'custom_created')
          : null,
        suggestions,
        highConfidence,
        usedInWorkoutsCount: item.usedInWorkoutsCount,
      });
    }

    return targets.sort((a, b) => {
      const aUnmapped = a.mappedTemplate === null ? 0 : 1;
      const bUnmapped = b.mappedTemplate === null ? 0 : 1;
      if (aUnmapped !== bUnmapped) return aUnmapped - bUnmapped;
      if (b.usedInWorkoutsCount !== a.usedInWorkoutsCount) {
        return b.usedInWorkoutsCount - a.usedInWorkoutsCount;
      }
      return a.exerciseName.localeCompare(b.exerciseName, 'es');
    });
  }

  async upsertMappings(
    items: ReadonlyArray<{ exerciseId: number; equipmentKey: string; hevyTemplateId: string }>
  ): Promise<{ targets: HevyMappingTargetDTO[]; retriedWorkouts: number }> {
    const ts = nowUnix();
    const stmt = this.sqlite.prepare(
      `INSERT INTO hevy_exercise_mappings (
         exercise_id, equipment_key, hevy_template_id, mapping_source, created_at, updated_at
       ) VALUES (?, ?, ?, 'manual', ?, ?)
       ON CONFLICT(exercise_id, equipment_key) DO UPDATE SET
         hevy_template_id = excluded.hevy_template_id,
         mapping_source = 'manual',
         updated_at = excluded.updated_at`
    );

    this.sqlite.transaction(() => {
      for (const item of items) {
        const tplExists = this.sqlite
          .prepare('SELECT 1 FROM hevy_exercise_templates WHERE id = ? LIMIT 1')
          .get(item.hevyTemplateId);
        if (!tplExists) {
          throw new HevyApiError(
            `Plantilla de Hevy '${item.hevyTemplateId}' no encontrada en caché. Sincroniza el catálogo primero.`,
            400
          );
        }
        stmt.run(item.exerciseId, item.equipmentKey, item.hevyTemplateId, ts, ts);
      }
    })();

    const retriedWorkouts = await this.retryPendingWorkouts();
    return { targets: this.listMappingTargets(), retriedWorkouts };
  }

  deleteMapping(exerciseId: number, equipmentKey: string): HevyMappingTargetDTO[] {
    this.sqlite
      .prepare('DELETE FROM hevy_exercise_mappings WHERE exercise_id = ? AND equipment_key = ?')
      .run(exerciseId, equipmentKey);
    return this.listMappingTargets();
  }

  private extractCreatedTemplateId(res: unknown): string | null {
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

  async createCustomExerciseAndMap(
    input: CreateCustomExerciseInput
  ): Promise<{ template: HevyTemplateDTO; targets: HevyMappingTargetDTO[]; retriedWorkouts: number }> {
    const apiKey = this.resolveApiKey();
    if (!isHevyEquipmentCategory(input.equipmentCategory)) {
      throw new HevyApiError('Categoría de equipamiento inválida para Hevy', 400);
    }
    if (!isHevyMuscleGroup(input.muscleGroup)) {
      throw new HevyApiError('Grupo muscular inválido para Hevy', 400);
    }

    const cleanTitle = input.title.trim();
    const normTitle = normalizeFitnessText(cleanTitle);
    const existingCustoms = this.sqlite
      .prepare('SELECT id, title FROM hevy_exercise_templates WHERE is_custom = 1')
      .all() as Array<{ id: string; title: string }>;
    const existingMatch = existingCustoms.find((c) => normalizeFitnessText(c.title) === normTitle);

    const ts = nowUnix();
    let templateId: string;

    if (existingMatch) {
      templateId = existingMatch.id;
    } else {
      const res = await this.requestJson<unknown>(apiKey, '/v1/exercise_templates', {
        method: 'POST',
        body: JSON.stringify({
          exercise: {
            title: cleanTitle,
            exercise_type: input.exerciseType,
            equipment_category: input.equipmentCategory,
            muscle_group: input.muscleGroup,
            other_muscles: input.otherMuscles ?? [],
          },
        }),
      });

      const extracted = this.extractCreatedTemplateId(res);
      if (!extracted) {
        throw new HevyApiError('Hevy no devolvió el ID del ejercicio personalizado', 502);
      }
      templateId = extracted;
    }

    this.sqlite.transaction(() => {
      if (!existingMatch) {
        this.sqlite
          .prepare(
            `INSERT INTO hevy_exercise_templates (
               id, title, type, primary_muscle_group, secondary_muscles_json,
               equipment, is_custom, thumbnail_url, updated_at
             ) VALUES (?, ?, ?, ?, ?, ?, 1, NULL, ?)
             ON CONFLICT(id) DO UPDATE SET
               title = excluded.title,
               type = excluded.type,
               primary_muscle_group = excluded.primary_muscle_group,
               secondary_muscles_json = excluded.secondary_muscles_json,
               equipment = excluded.equipment,
               is_custom = 1,
               updated_at = excluded.updated_at`
          )
          .run(
            templateId,
            cleanTitle,
            input.exerciseType,
            input.muscleGroup,
            JSON.stringify(input.otherMuscles ?? []),
            input.equipmentCategory,
            ts
          );
      }

      this.sqlite
        .prepare(
          `INSERT INTO hevy_exercise_mappings (
             exercise_id, equipment_key, hevy_template_id, mapping_source, created_at, updated_at
           ) VALUES (?, ?, ?, 'custom_created', ?, ?)
           ON CONFLICT(exercise_id, equipment_key) DO UPDATE SET
             hevy_template_id = excluded.hevy_template_id,
             mapping_source = 'custom_created',
             updated_at = excluded.updated_at`
        )
        .run(input.exerciseId, input.equipmentKey, templateId, ts, ts);
    })();

    const retriedWorkouts = await this.retryPendingWorkouts();
    const templateRow = this.sqlite
      .prepare('SELECT * FROM hevy_exercise_templates WHERE id = ? LIMIT 1')
      .get(templateId) as HevyTemplateRow;

    return {
      template: rowToTemplateDto(templateRow),
      targets: this.listMappingTargets(),
      retriedWorkouts,
    };
  }

  private loadMappingLookup(): {
    byPair: Map<string, { hevyTemplateId: string; templateType: string }>;
  } {
    const rows = this.sqlite
      .prepare(
        `SELECT m.exercise_id, m.equipment_key, m.hevy_template_id,
                COALESCE(t.type, 'weight_reps') AS template_type
         FROM hevy_exercise_mappings m
         LEFT JOIN hevy_exercise_templates t ON t.id = m.hevy_template_id`
      )
      .all() as Array<{
      exercise_id: number;
      equipment_key: string;
      hevy_template_id: string;
      template_type: string;
    }>;

    const byPair = new Map<string, { hevyTemplateId: string; templateType: string }>();
    for (const r of rows) {
      byPair.set(`${r.exercise_id}::${r.equipment_key}`, {
        hevyTemplateId: r.hevy_template_id,
        templateType: r.template_type,
      });
    }
    return { byPair };
  }

  private resolveSetMapping(
    byPair: ReadonlyMap<string, { hevyTemplateId: string; templateType: string }>,
    exerciseId: number,
    equipment: ExerciseEquipment | null
  ): { hevyTemplateId: string; templateType: string } | null {
    const eqKey = equipment ?? '';
    const exact = byPair.get(`${exerciseId}::${eqKey}`);
    if (exact) return exact;
    if (eqKey !== '') {
      const fallback = byPair.get(`${exerciseId}::`);
      if (fallback) return fallback;
    }
    return null;
  }

  private collectMissingMappings(workout: FitnessWorkoutDTO): HevyUnmappedExerciseDTO[] {
    const { byPair } = this.loadMappingLookup();
    const missing = new Map<string, HevyUnmappedExerciseDTO>();
    for (const s of workout.sets) {
      if (!s.isCompleted) continue;
      if (this.resolveSetMapping(byPair, s.exerciseId, s.equipment)) continue;
      const eqKey = s.equipment ?? '';
      const key = `${s.exerciseId}::${eqKey}`;
      if (!missing.has(key)) {
        missing.set(key, {
          exerciseId: s.exerciseId,
          exerciseName: s.exerciseName,
          equipmentKey: eqKey,
        });
      }
    }
    return Array.from(missing.values());
  }

  private isClimbingWorkout(workout: FitnessWorkoutDTO): boolean {
    return workout.activityKind === 'indoor_climbing' || workout.climbingRoutes.length > 0;
  }

  private isEligibleHevyWorkout(workout: FitnessWorkoutDTO): boolean {
    if (this.isClimbingWorkout(workout)) {
      return workout.climbingRoutes.some((r) => r.isCompleted);
    }
    return workout.sets.some((s) => s.isCompleted);
  }

  isWorkoutAlreadySynced(workoutId: number): boolean {
    const row = this.sqlite
      .prepare("SELECT 1 FROM hevy_workout_syncs WHERE workout_id = ? AND status = 'synced' LIMIT 1")
      .get(workoutId);
    return Boolean(row);
  }

  private loadTemplateIdsByNormalizedTitle(): Map<string, string> {
    const rows = this.sqlite
      .prepare('SELECT id, title FROM hevy_exercise_templates ORDER BY is_custom DESC')
      .all() as Array<{ id: string; title: string }>;
    const map = new Map<string, string>();
    for (const r of rows) {
      const norm = normalizeFitnessText(r.title);
      if (norm && !map.has(norm)) {
        map.set(norm, r.id);
      }
    }
    return map;
  }

  private async ensureClimbingTemplates(
    apiKey: string,
    titles: ReadonlyArray<string>
  ): Promise<Map<string, string>> {
    const uniqueTitles = Array.from(new Set(titles));
    let byNormTitle = this.loadTemplateIdsByNormalizedTitle();
    const resolved = new Map<string, string>();
    let refetchedCatalog = false;

    for (const title of uniqueTitles) {
      const norm = normalizeFitnessText(title);
      const cachedId = byNormTitle.get(norm);
      if (cachedId) {
        resolved.set(title, cachedId);
        continue;
      }

      let templateId: string | null = null;
      try {
        const res = await this.requestJson<unknown>(apiKey, '/v1/exercise_templates', {
          method: 'POST',
          body: JSON.stringify({
            exercise: {
              title,
              exercise_type: 'reps_only',
              equipment_category: 'none',
              muscle_group: CLIMBING_HEVY_PRIMARY_MUSCLE,
              other_muscles: [...CLIMBING_HEVY_OTHER_MUSCLES],
            },
          }),
        });
        templateId = this.extractCreatedTemplateId(res);
      } catch (err) {
        if (
          err instanceof HevyApiError &&
          (err.statusCode === 400 || err.statusCode === 409) &&
          !refetchedCatalog
        ) {
          refetchedCatalog = true;
          await this.fetchAndCacheAllTemplates(apiKey);
          byNormTitle = this.loadTemplateIdsByNormalizedTitle();
          const refreshedId = byNormTitle.get(norm);
          if (refreshedId) {
            resolved.set(title, refreshedId);
            continue;
          }
        }
        throw err;
      }

      if (!templateId) {
        throw new HevyApiError(`Hevy no devolvió el ID para el ejercicio de escalada "${title}"`, 502);
      }

      const ts = nowUnix();
      this.sqlite
        .prepare(
          `INSERT INTO hevy_exercise_templates (
             id, title, type, primary_muscle_group, secondary_muscles_json,
             equipment, is_custom, thumbnail_url, updated_at
           ) VALUES (?, ?, 'reps_only', ?, ?, 'none', 1, NULL, ?)
           ON CONFLICT(id) DO UPDATE SET
             title = excluded.title,
             type = excluded.type,
             primary_muscle_group = excluded.primary_muscle_group,
             secondary_muscles_json = excluded.secondary_muscles_json,
             equipment = excluded.equipment,
             is_custom = 1,
             updated_at = excluded.updated_at`
        )
        .run(
          templateId,
          title,
          CLIMBING_HEVY_PRIMARY_MUSCLE,
          JSON.stringify([...CLIMBING_HEVY_OTHER_MUSCLES]),
          ts
        );

      byNormTitle.set(norm, templateId);
      resolved.set(title, templateId);
    }

    return resolved;
  }

  /**
   * Pre-crea en Hevy todas las plantillas personalizadas de escalada (los 7 colores Natural Climb
   * más cualquier combinación o grado manual ya registrado en rutas completadas).
   */
  async ensureAllClimbingTemplates(): Promise<Array<{ title: string; templateId: string }>> {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      throw new HevyApiError('Configura primero tu API key de Hevy', 400);
    }

    const titles: string[] = [];
    const seen = new Set<string>();
    const addTitle = (title: string) => {
      if (!seen.has(title)) {
        seen.add(title);
        titles.push(title);
      }
    };

    for (const lvl of NATURAL_CLIMB_LEVELS) {
      addTitle(formatClimbingHevyExerciseTitle({ colors: [lvl.id], manualGrade: null }));
    }

    const distinctRoutes = this.sqlite
      .prepare(
        `SELECT DISTINCT colors_json, manual_grade
         FROM fitness_climbing_routes
         WHERE is_completed = 1
         ORDER BY colors_json ASC, manual_grade ASC`
      )
      .all() as Array<{ colors_json: string; manual_grade: string | null }>;

    for (const row of distinctRoutes) {
      const colors = parseClimbingColorsJson(row.colors_json);
      addTitle(formatClimbingHevyExerciseTitle({ colors, manualGrade: row.manual_grade }));
    }

    const resolved = await this.ensureClimbingTemplates(apiKey, titles);
    return titles.map((title) => ({
      title,
      templateId: resolved.get(title)!,
    }));
  }

  private upsertWorkoutSyncRow(params: {
    workoutId: number;
    hevyWorkoutId: string | null;
    status: 'synced' | 'pending_mapping' | 'syncing' | 'error';
    unmappedExercises?: HevyUnmappedExerciseDTO[];
    lastError?: string | null;
    payloadHash?: string | null;
    obsessionTrackKey?: string | null;
    obsessionLabel?: string | null;
    syncedAt?: number | null;
  }): HevyWorkoutSyncInfoDTO {
    const ts = nowUnix();
    const unmapped = params.unmappedExercises ?? [];
    if (!this.sqlite.open) {
      return {
        status: params.status,
        hevyWorkoutId: params.hevyWorkoutId,
        syncedAt: params.syncedAt ?? null,
        lastError: params.lastError ?? null,
        unmappedExercises: unmapped,
      };
    }
    const workoutExists = this.sqlite
      .prepare('SELECT 1 FROM fitness_workouts WHERE id = ? LIMIT 1')
      .get(params.workoutId);
    if (!workoutExists) {
      return {
        status: params.status,
        hevyWorkoutId: params.hevyWorkoutId,
        syncedAt: params.syncedAt ?? null,
        lastError: params.lastError ?? null,
        unmappedExercises: unmapped,
      };
    }
    this.sqlite
      .prepare(
        `INSERT INTO hevy_workout_syncs (
           workout_id, hevy_workout_id, status, unmapped_json, last_error, payload_hash,
           obsession_track_key, obsession_label, synced_at, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(workout_id) DO UPDATE SET
           hevy_workout_id = COALESCE(excluded.hevy_workout_id, hevy_workout_syncs.hevy_workout_id),
           status = excluded.status,
           unmapped_json = excluded.unmapped_json,
           last_error = excluded.last_error,
           payload_hash = COALESCE(excluded.payload_hash, hevy_workout_syncs.payload_hash),
           obsession_track_key = CASE
             WHEN excluded.status = 'synced' THEN excluded.obsession_track_key
             WHEN hevy_workout_syncs.status = 'synced' THEN hevy_workout_syncs.obsession_track_key
             ELSE NULL
           END,
           obsession_label = CASE
             WHEN excluded.status = 'synced' THEN excluded.obsession_label
             WHEN hevy_workout_syncs.status = 'synced' THEN hevy_workout_syncs.obsession_label
             ELSE NULL
           END,
           synced_at = COALESCE(excluded.synced_at, hevy_workout_syncs.synced_at),
           updated_at = excluded.updated_at`
      )
      .run(
        params.workoutId,
        params.hevyWorkoutId,
        params.status,
        JSON.stringify(unmapped),
        params.lastError ?? null,
        params.payloadHash ?? null,
        params.status === 'synced' ? (params.obsessionTrackKey ?? null) : null,
        params.status === 'synced' ? (params.obsessionLabel ?? null) : null,
        params.syncedAt ?? null,
        ts
      );

    const row = this.sqlite
      .prepare(
        'SELECT workout_id, hevy_workout_id, status, unmapped_json, last_error, payload_hash, synced_at FROM hevy_workout_syncs WHERE workout_id = ?'
      )
      .get(params.workoutId) as HevyWorkoutSyncRow;

    return {
      status: row.status as HevyWorkoutSyncInfoDTO['status'],
      hevyWorkoutId: row.hevy_workout_id,
      syncedAt: row.synced_at,
      lastError: row.last_error,
      unmappedExercises: unmapped,
    };
  }

  /**
   * Evalúa rápidamente si faltan mapeos antes de responder al cliente y lanza la subida en segundo plano.
   * Nunca re-envía sesiones ya subidas a Hevy.
   */
  evaluateOrEnqueueWorkoutSync(workoutId: number): void {
    if (!this.isEnabled() || this.isWorkoutAlreadySynced(workoutId)) return;
    if (this.inFlightWorkouts.has(workoutId)) return;
    const workout = this.fitness.getWorkoutById(workoutId);
    if (!this.isEligibleHevyWorkout(workout)) return;

    if (!this.isClimbingWorkout(workout)) {
      const missing = this.collectMissingMappings(workout);
      if (missing.length > 0) {
        this.upsertWorkoutSyncRow({
          workoutId,
          hevyWorkoutId: null,
          status: 'pending_mapping',
          unmappedExercises: missing,
          lastError: null,
        });
        return;
      }
    }

    this.upsertWorkoutSyncRow({
      workoutId,
      hevyWorkoutId: null,
      status: 'syncing',
      unmappedExercises: [],
      lastError: null,
    });

    void this.syncWorkout(workoutId).catch((err) => {
      console.error(`[Hevy] Error sincronizando entreno ${workoutId}:`, err);
    });
  }

  hasWorkoutSyncRecord(workoutId: number): boolean {
    const row = this.sqlite
      .prepare('SELECT 1 FROM hevy_workout_syncs WHERE workout_id = ? LIMIT 1')
      .get(workoutId);
    return Boolean(row);
  }

  getSyncedHevyWorkoutId(workoutId: number): string | null {
    const row = this.sqlite
      .prepare('SELECT hevy_workout_id FROM hevy_workout_syncs WHERE workout_id = ? LIMIT 1')
      .get(workoutId) as { hevy_workout_id: string | null } | undefined;
    return row?.hevy_workout_id ?? null;
  }

  private getUsedObsessionTrackKeys(excludeWorkoutId: number): Set<string> {
    const rows = this.sqlite
      .prepare(
        `SELECT obsession_track_key
         FROM hevy_workout_syncs
         WHERE status = 'synced'
           AND obsession_track_key IS NOT NULL
           AND workout_id != ?`
      )
      .all(excludeWorkoutId) as Array<{ obsession_track_key: string }>;
    return new Set(rows.map((r) => r.obsession_track_key));
  }

  private async loadObsessionTrack(
    workout: FitnessWorkoutDTO,
    usedKeys: ReadonlySet<string>
  ): Promise<RecentObsessionTrack | null> {
    if (!this.music) return null;
    try {
      return await this.music.getRecentObsessionTrack(workout, usedKeys);
    } catch (err) {
      console.warn(
        '[Hevy] No se pudo obtener la obsesión musical reciente del entreno:',
        err instanceof Error ? err.message : String(err)
      );
      return null;
    }
  }

  private wrapHevyWorkoutPayload(
    workout: FitnessWorkoutDTO,
    exercises: ReadonlyArray<Record<string, unknown>>,
    description: string | null
  ): Record<string, unknown> {
    const startSec = workout.startedAt;
    const rawEndSec =
      workout.finishedAt != null && workout.finishedAt > startSec
        ? workout.finishedAt
        : startSec + Math.max(1, workout.durationMinutes || 45) * 60;
    const endSec = Math.max(startSec + 60, rawEndSec);

    // Solo se envía la obsesión reciente (Traza); siempre como borrador privado sin notas.
    return {
      workout: {
        title: workout.name,
        description,
        start_time: new Date(startSec * 1000).toISOString(),
        end_time: new Date(endSec * 1000).toISOString(),
        is_private: true,
        exercises,
      },
    };
  }

  private buildWorkoutPayload(
    workout: FitnessWorkoutDTO,
    description: string | null = null
  ): Record<string, unknown> {
    const { byPair } = this.loadMappingLookup();
    const completedSets = workout.sets.filter((s) => s.isCompleted);

    const groupedExercises: Array<{
      exercise_template_id: string;
      superset_id: null;
      sets: Array<{
        type: string;
        weight_kg: number | null;
        reps: number | null;
        distance_meters: null;
        duration_seconds: number | null;
        custom_metric: null;
        rpe: number | null;
      }>;
    }> = [];

    for (const s of completedSets) {
      const resolved = this.resolveSetMapping(byPair, s.exerciseId, s.equipment);
      if (!resolved) {
        throw new HevyApiError(`Ejercicio sin mapear: ${s.exerciseName}`, 400);
      }

      let currentGroup = groupedExercises[groupedExercises.length - 1];
      if (!currentGroup || currentGroup.exercise_template_id !== resolved.hevyTemplateId) {
        currentGroup = {
          exercise_template_id: resolved.hevyTemplateId,
          superset_id: null,
          sets: [],
        };
        groupedExercises.push(currentGroup);
      }

      const tType = resolved.templateType;
      let reps: number | null = Math.max(0, Math.round(s.reps));
      let durationSeconds: number | null = null;
      let weightKg: number | null =
        s.loadMode === 'options' || (s.loadMode === 'bodyweight' && s.weightKg <= 0)
          ? null
          : s.weightKg;

      if (tType === 'duration' || tType === 'weight_duration') {
        durationSeconds = Math.max(1, Math.round(s.reps));
        reps = null;
        weightKg = tType === 'weight_duration' && s.weightKg > 0 ? s.weightKg : null;
      } else if (tType === 'reps_only') {
        weightKg = null;
      }

      currentGroup.sets.push({
        type: s.setType,
        weight_kg: weightKg,
        reps,
        distance_meters: null,
        duration_seconds: durationSeconds,
        custom_metric: null,
        rpe: rirToHevyRpe(s.rir),
      });
    }

    return this.wrapHevyWorkoutPayload(workout, groupedExercises, description);
  }

  private buildClimbingWorkoutPayload(
    workout: FitnessWorkoutDTO,
    templateIdByTitle: ReadonlyMap<string, string>,
    description: string | null = null
  ): Record<string, unknown> {
    const completedRoutes = workout.climbingRoutes.filter((r) => r.isCompleted);
    const groupedByTitle = new Map<
      string,
      {
        exercise_template_id: string;
        superset_id: null;
        sets: Array<{
          type: 'normal';
          weight_kg: null;
          reps: 1;
          distance_meters: null;
          duration_seconds: null;
          custom_metric: null;
          rpe: null;
        }>;
      }
    >();

    for (const r of completedRoutes) {
      const title = formatClimbingHevyExerciseTitle(r);
      const templateId = templateIdByTitle.get(title);
      if (!templateId) {
        throw new HevyApiError(`No se encontró plantilla de Hevy para "${title}"`, 502);
      }

      let group = groupedByTitle.get(title);
      if (!group) {
        group = {
          exercise_template_id: templateId,
          superset_id: null,
          sets: [],
        };
        groupedByTitle.set(title, group);
      }
      group.sets.push({
        type: 'normal',
        weight_kg: null,
        reps: 1,
        distance_meters: null,
        duration_seconds: null,
        custom_metric: null,
        rpe: null,
      });
    }

    return this.wrapHevyWorkoutPayload(workout, Array.from(groupedByTitle.values()), description);
  }

  /**
   * Sube una sesión individual (fuerza o escalada) como borrador privado a Hevy (`POST /v1/workouts`).
   * Nunca sobrescribe publicaciones previas salvo que `forceNewPost` sea `true` (subida de una copia nueva).
   */
  async syncWorkout(
    workoutId: number,
    options: { forceNewPost?: boolean } = {}
  ): Promise<HevyWorkoutSyncInfoDTO | null> {
    const existingInFlight = this.inFlightWorkouts.get(workoutId);
    if (existingInFlight) {
      return existingInFlight;
    }
    const promise = this.executeSyncWorkout(workoutId, options).finally(() => {
      if (this.inFlightWorkouts.get(workoutId) === promise) {
        this.inFlightWorkouts.delete(workoutId);
      }
    });
    this.inFlightWorkouts.set(workoutId, promise);
    return promise;
  }

  private async executeSyncWorkout(
    workoutId: number,
    options: { forceNewPost?: boolean } = {}
  ): Promise<HevyWorkoutSyncInfoDTO | null> {
    const workout = this.fitness.getWorkoutById(workoutId);
    if (!this.isEligibleHevyWorkout(workout)) {
      return null;
    }

    const existing = this.sqlite
      .prepare(
        'SELECT workout_id, hevy_workout_id, status, unmapped_json, last_error, payload_hash, synced_at FROM hevy_workout_syncs WHERE workout_id = ?'
      )
      .get(workoutId) as HevyWorkoutSyncRow | undefined;

    if (existing?.status === 'synced' && !options.forceNewPost) {
      let unmappedExercises: HevyUnmappedExerciseDTO[] = [];
      try {
        const parsed: unknown = JSON.parse(existing.unmapped_json);
        if (Array.isArray(parsed)) unmappedExercises = parsed as HevyUnmappedExerciseDTO[];
      } catch {
        unmappedExercises = [];
      }
      return {
        status: 'synced',
        hevyWorkoutId: existing.hevy_workout_id,
        syncedAt: existing.synced_at,
        lastError: existing.last_error,
        unmappedExercises,
      };
    }

    const isClimbing = this.isClimbingWorkout(workout);
    if (!isClimbing) {
      const missing = this.collectMissingMappings(workout);
      if (missing.length > 0) {
        return this.upsertWorkoutSyncRow({
          workoutId,
          hevyWorkoutId: null,
          status: 'pending_mapping',
          unmappedExercises: missing,
          lastError: null,
        });
      }
    }

    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      return this.upsertWorkoutSyncRow({
        workoutId,
        hevyWorkoutId: null,
        status: 'error',
        unmappedExercises: [],
        lastError: 'API key de Hevy no configurada',
      });
    }

    const usedKeys = this.getUsedObsessionTrackKeys(workoutId);
    const obsession = await this.loadObsessionTrack(workout, usedKeys);
    const description = formatHevyObsessionDescription(obsession);

    try {
      let payload: Record<string, unknown>;
      if (isClimbing) {
        const completedRoutes = workout.climbingRoutes.filter((r) => r.isCompleted);
        const titles = completedRoutes.map((r) => formatClimbingHevyExerciseTitle(r));
        const templateIdByTitle = await this.ensureClimbingTemplates(apiKey, titles);
        payload = this.buildClimbingWorkoutPayload(workout, templateIdByTitle, description);
      } else {
        payload = this.buildWorkoutPayload(workout, description);
      }

      const payloadStr = JSON.stringify(payload);
      const payloadHash = crypto.createHash('sha256').update(payloadStr).digest('hex');

      const responseData = await this.requestJson(apiKey, '/v1/workouts', {
        method: 'POST',
        body: payloadStr,
      });

      const hevyWorkoutId = this.extractHevyWorkoutId(responseData, null);
      return this.upsertWorkoutSyncRow({
        workoutId,
        hevyWorkoutId,
        status: 'synced',
        unmappedExercises: [],
        lastError: null,
        payloadHash,
        obsessionTrackKey: obsession?.trackKey ?? null,
        obsessionLabel: obsession ? `${obsession.artistName} - ${obsession.title}` : null,
        syncedAt: nowUnix(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error subiendo entreno a Hevy';
      return this.upsertWorkoutSyncRow({
        workoutId,
        hevyWorkoutId: null,
        status: 'error',
        unmappedExercises: [],
        lastError: msg,
      });
    }
  }

  private extractHevyWorkoutId(data: unknown, fallbackId: string | null): string | null {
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

  async retryPendingWorkouts(): Promise<number> {
    if (!this.isEnabled()) return 0;
    const pendingRows = this.sqlite
      .prepare(
        `SELECT s.workout_id
         FROM hevy_workout_syncs s
         JOIN fitness_workouts w ON w.id = s.workout_id
         WHERE s.status = 'pending_mapping'
         ORDER BY w.date_iso ASC, w.started_at ASC, w.id ASC`
      )
      .all() as Array<{ workout_id: number }>;

    let syncedCount = 0;
    const delSyncStmt = this.sqlite.prepare('DELETE FROM hevy_workout_syncs WHERE workout_id = ?');
    for (const row of pendingRows) {
      const workout = this.fitness.getWorkoutById(row.workout_id);
      if (!this.isEligibleHevyWorkout(workout)) {
        delSyncStmt.run(row.workout_id);
        continue;
      }
      if (!this.isClimbingWorkout(workout)) {
        const missing = this.collectMissingMappings(workout);
        if (missing.length > 0) {
          this.upsertWorkoutSyncRow({
            workoutId: row.workout_id,
            hevyWorkoutId: null,
            status: 'pending_mapping',
            unmappedExercises: missing,
            lastError: null,
          });
          continue;
        }
      }
      const outcome = await this.syncWorkout(row.workout_id);
      if (outcome?.status === 'synced') syncedCount += 1;
    }
    return syncedCount;
  }

  private async ensurePetaoRoutineFolder(apiKey: string): Promise<number | null> {
    const savedIdRaw = this.settings.getRaw(SETTING_KEYS.HEVY_ROUTINE_FOLDER_ID);
    const savedId = savedIdRaw ? Number(savedIdRaw) : NaN;

    const folders: Array<{ id: number; title: string }> = [];
    let page = 1;
    let pageCount = 1;
    do {
      const foldersRes = await this.requestJson<{
        page?: number;
        page_count?: number;
        routine_folders?: Array<{ id: number; title: string }>;
      }>(apiKey, `/v1/routine_folders?page=${page}&pageSize=50`);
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
      this.settings.setRaw(SETTING_KEYS.HEVY_ROUTINE_FOLDER_ID, String(byTitle.id));
      return byTitle.id;
    }

    const created = await this.requestJson<{ id?: number; routine_folder?: { id?: number } }>(
      apiKey,
      '/v1/routine_folders',
      {
        method: 'POST',
        body: JSON.stringify({ routine_folder: { title: 'Petao' } }),
      }
    );
    const newId = created?.id ?? created?.routine_folder?.id ?? null;
    if (typeof newId === 'number' && Number.isInteger(newId)) {
      this.settings.setRaw(SETTING_KEYS.HEVY_ROUTINE_FOLDER_ID, String(newId));
      return newId;
    }
    return null;
  }

  private resolveRoutineItemMapping(
    byPair: ReadonlyMap<string, { hevyTemplateId: string; templateType: string }>,
    exerciseId: number,
    equipment: ExerciseEquipment | null
  ): { hevyTemplateId: string; templateType: string } | null {
    const direct = this.resolveSetMapping(byPair, exerciseId, equipment);
    if (direct) return direct;
    // Si la rutina apunta a un ejercicio genérico (equipment = null), reutilizar el primer mapeo del ejercicio
    for (const [key, val] of byPair.entries()) {
      if (key.startsWith(`${exerciseId}::`)) {
        return val;
      }
    }
    return null;
  }

  async syncRoutines(): Promise<HevyRoutineSyncResultDTO> {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      throw new HevyApiError('Configura primero tu API key de Hevy', 400);
    }

    const folderId = await this.ensurePetaoRoutineFolder(apiKey);
    const routines: FitnessRoutineDTO[] = this.fitness.listRoutines(false);
    const { byPair } = this.loadMappingLookup();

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
        const mapped = this.resolveRoutineItemMapping(byPair, item.exerciseId, item.equipment);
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

      const existing = this.sqlite
        .prepare('SELECT hevy_routine_id FROM hevy_routine_syncs WHERE routine_id = ?')
        .get(routine.id) as { hevy_routine_id: string } | undefined;

      try {
        const createInHevy = () =>
          this.requestJson<{ routine?: { id?: string } }>(apiKey, '/v1/routines', {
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
            resData = await this.requestJson<{ routine?: { id?: string } }>(
              apiKey,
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
          this.sqlite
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
}

