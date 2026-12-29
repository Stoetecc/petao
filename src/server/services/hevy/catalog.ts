import type Database from 'better-sqlite3';
import type { z } from 'zod';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessClimbingRouteDTO,
  HevyMappingSuggestionDTO,
  HevyMappingTargetDTO,
  HevyTemplateDTO,
  MuscleGroup,
  MuscleSubgroup,
} from '../../../shared/types.js';
import { NATURAL_CLIMB_LEVELS } from '../../../shared/climbing.js';
import {
  HEVY_EQUIPMENT_CATEGORIES,
  HEVY_MUSCLE_GROUPS,
  type createHevyCustomExerciseSchema,
} from '../../../shared/schemas.js';
import { nowUnix } from '../../utils/time.js';
import { parseClimbingColorsJson } from '../fitness/climbing.js';
import type { SettingsService } from '../settings.js';
import {
  CLIMBING_HEVY_OTHER_MUSCLES,
  CLIMBING_HEVY_PRIMARY_MUSCLE,
  formatClimbingHevyExerciseTitle,
  HevyApiError,
  isHevyEquipmentCategory,
  isHevyMuscleGroup,
  mapPetaoMusclesToHevy,
  normalizeFitnessText,
  rowToTemplateDto,
  scoreTemplateMatch,
  translateEsFitnessText,
  type CreateCustomExerciseInput,
  type HevyMappingRow,
  type HevyTemplateRow,
} from './matching.js';
import { extractCreatedTemplateId, fetchAndCacheAllTemplates, resolveApiKey, requestHevyJson } from './client.js';

export interface HevyCatalogDeps {
  sqlite: Database.Database;
  settings: SettingsService;
  fetchImpl: typeof fetch;
}

export function listTemplates(sqlite: Database.Database, query?: string, muscleGroup?: string): HevyTemplateDTO[] {
    const rows = sqlite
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


export function listMappingTargets(sqlite: Database.Database, includeSuggestions = true): HevyMappingTargetDTO[] {
    const exerciseRows = sqlite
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

    const usedRows = sqlite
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

    const mappingRows = sqlite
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

    const tplRows = sqlite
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

export async function upsertMappings(deps: HevyCatalogDeps, 
    items: ReadonlyArray<{ exerciseId: number; equipmentKey: string; hevyTemplateId: string }>
  ): Promise<{ targets: HevyMappingTargetDTO[]; retriedWorkouts: number }> {
    const ts = nowUnix();
    const stmt = deps.sqlite.prepare(
      `INSERT INTO hevy_exercise_mappings (
         exercise_id, equipment_key, hevy_template_id, mapping_source, created_at, updated_at
       ) VALUES (?, ?, ?, 'manual', ?, ?)
       ON CONFLICT(exercise_id, equipment_key) DO UPDATE SET
         hevy_template_id = excluded.hevy_template_id,
         mapping_source = 'manual',
         updated_at = excluded.updated_at`
    );

    deps.sqlite.transaction(() => {
      for (const item of items) {
        const tplExists = deps.sqlite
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

    const retriedWorkouts = await 0;
    return { targets: listMappingTargets(deps.sqlite, ), retriedWorkouts };
  }

export function deleteMapping(sqlite: Database.Database, exerciseId: number, equipmentKey: string): HevyMappingTargetDTO[] {
    sqlite
      .prepare('DELETE FROM hevy_exercise_mappings WHERE exercise_id = ? AND equipment_key = ?')
      .run(exerciseId, equipmentKey);
    return listMappingTargets(sqlite);
  }


export async function createCustomExerciseAndMap(deps: HevyCatalogDeps, 
    input: CreateCustomExerciseInput
  ): Promise<{ template: HevyTemplateDTO; targets: HevyMappingTargetDTO[]; retriedWorkouts: number }> {
    const apiKey = resolveApiKey(deps.settings, );
    if (!isHevyEquipmentCategory(input.equipmentCategory)) {
      throw new HevyApiError('Categoría de equipamiento inválida para Hevy', 400);
    }
    if (!isHevyMuscleGroup(input.muscleGroup)) {
      throw new HevyApiError('Grupo muscular inválido para Hevy', 400);
    }

    const cleanTitle = input.title.trim();
    const normTitle = normalizeFitnessText(cleanTitle);
    const existingCustoms = deps.sqlite
      .prepare('SELECT id, title FROM hevy_exercise_templates WHERE is_custom = 1')
      .all() as Array<{ id: string; title: string }>;
    const existingMatch = existingCustoms.find((c) => normalizeFitnessText(c.title) === normTitle);

    const ts = nowUnix();
    let templateId: string;

    if (existingMatch) {
      templateId = existingMatch.id;
    } else {
      const res = await requestHevyJson<unknown>(deps.fetchImpl, apiKey, '/v1/exercise_templates', {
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

      const extracted = extractCreatedTemplateId(res);
      if (!extracted) {
        throw new HevyApiError('Hevy no devolvió el ID del ejercicio personalizado', 502);
      }
      templateId = extracted;
    }

    deps.sqlite.transaction(() => {
      if (!existingMatch) {
        deps.sqlite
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

      deps.sqlite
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

    const retriedWorkouts = await 0;
    const templateRow = deps.sqlite
      .prepare('SELECT * FROM hevy_exercise_templates WHERE id = ? LIMIT 1')
      .get(templateId) as HevyTemplateRow;

    return {
      template: rowToTemplateDto(templateRow),
      targets: listMappingTargets(deps.sqlite, ),
      retriedWorkouts,
    };
  }

export function loadMappingLookup(sqlite: Database.Database): {
    byPair: Map<string, { hevyTemplateId: string; templateType: string }>;
  } {
    const rows = sqlite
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

export function resolveSetMapping(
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


export function loadTemplateIdsByNormalizedTitle(sqlite: Database.Database): Map<string, string> {
    const rows = sqlite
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

export async function ensureClimbingTemplates(deps: HevyCatalogDeps, 
    apiKey: string,
    titles: ReadonlyArray<string>
  ): Promise<Map<string, string>> {
    const uniqueTitles = Array.from(new Set(titles));
    let byNormTitle = loadTemplateIdsByNormalizedTitle(deps.sqlite);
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
        const res = await requestHevyJson<unknown>(deps.fetchImpl, apiKey, '/v1/exercise_templates', {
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
        templateId = extractCreatedTemplateId(res);
      } catch (err) {
        if (
          err instanceof HevyApiError &&
          (err.statusCode === 400 || err.statusCode === 409) &&
          !refetchedCatalog
        ) {
          refetchedCatalog = true;
          await fetchAndCacheAllTemplates(deps, apiKey);
          byNormTitle = loadTemplateIdsByNormalizedTitle(deps.sqlite);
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
      deps.sqlite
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
export async function ensureAllClimbingTemplates(deps: HevyCatalogDeps): Promise<Array<{ title: string; templateId: string }>> {
    const apiKey = resolveApiKey(deps.settings, );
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

    const distinctRoutes = deps.sqlite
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

    const resolved = await ensureClimbingTemplates(deps, apiKey, titles);
    return titles.map((title) => ({
      title,
      templateId: resolved.get(title)!,
    }));
  }

