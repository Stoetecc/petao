import { EXERCISE_LIBRARY } from './exercise-library.js';
import { EXERCISE_LIBRARY_EN } from './exercise-library-en.js';
import {
  buildInitialSetsForExercise,
  formatKg,
  formatReps,
  parseDecimal,
} from './live-workout.js';
import { MUSCLE_SUBGROUP_BY_ID } from './muscle-taxonomy.js';
import type {
  DailyDiscomfortMap,
  DiscomfortSeverity,
  DiscomfortZoneId,
  ExerciseEquipment,
  ExerciseLibraryItemDTO,
  FitnessExerciseDTO,
  SharedActiveWorkoutDraft,
  SharedDraftExerciseBlock,
  SharedDraftSetRow,
} from './types.js';
import { applyDeloadToPendingSet } from './workout-deload.js';

export interface SubstituteMatchedDiscomfort {
  zone: DiscomfortZoneId;
  severity: DiscomfortSeverity;
}

export interface SubstituteCatalogCandidate {
  exercise: FitnessExerciseDTO;
  preferredEquipment: ExerciseEquipment | null;
  score: number;
  sharedPrimaryCount: number;
  sharedCrossCount: number;
  sameMuscleGroup: boolean;
  hasHistory: boolean;
  matchedDiscomforts: SubstituteMatchedDiscomfort[];
}

export interface SubstituteLibraryCandidate {
  item: ExerciseLibraryItemDTO;
  score: number;
  sharedPrimaryCount: number;
}

export interface RankedSubstitutesResult {
  catalogCandidates: SubstituteCatalogCandidate[];
  libraryCandidates: SubstituteLibraryCandidate[];
}

function normalizeText(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

function roundToStep(value: number, step: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value / step) * step;
}

function findDiscomfortHitsForSubgroups(
  subgroups: ReadonlyArray<string>,
  activeDiscomforts?: DailyDiscomfortMap | null
): SubstituteMatchedDiscomfort[] {
  if (!activeDiscomforts) return [];
  const worstByZone = new Map<DiscomfortZoneId, DiscomfortSeverity>();
  for (const sg of subgroups) {
    const def = MUSCLE_SUBGROUP_BY_ID[sg as keyof typeof MUSCLE_SUBGROUP_BY_ID];
    if (!def) continue;
    for (const zone of def.discomfortZones) {
      const sev = activeDiscomforts[zone];
      if (!sev || sev < 2) continue;
      const prev = worstByZone.get(zone);
      if (!prev || sev > prev) {
        worstByZone.set(zone, sev);
      }
    }
  }
  return Array.from(worstByZone.entries()).map(([zone, severity]) => ({ zone, severity }));
}

function resolveDiscomfortPenalty(hits: ReadonlyArray<SubstituteMatchedDiscomfort>): number {
  if (hits.length === 0) return 0;
  const maxSev = Math.max(...hits.map((h) => h.severity));
  if (maxSev >= 3) return -250;
  if (maxSev >= 2) return -120;
  return 0;
}

/**
 * Ordena ejercicios alternativos del catálogo (y hasta 4 de la biblioteca curada)
 * según solape de subgrupos musculares, historial propio, equipamiento y molestias activas.
 */
export function rankSubstituteExercises(params: {
  sourceExercise: Pick<
    FitnessExerciseDTO,
    | 'id'
    | 'name'
    | 'muscleGroup'
    | 'secondaryMuscles'
    | 'primarySubgroups'
    | 'secondarySubgroups'
    | 'equipment'
    | 'loadMode'
  >;
  catalog: ReadonlyArray<FitnessExerciseDTO>;
  library?: ReadonlyArray<ExerciseLibraryItemDTO>;
  exerciseIdsInDraft?: ReadonlySet<number>;
  activeDiscomforts?: DailyDiscomfortMap | null;
  equipmentFilter?: ExerciseEquipment | 'all';
  query?: string;
}): RankedSubstitutesResult {
  const {
    sourceExercise,
    catalog,
    library = EXERCISE_LIBRARY,
    exerciseIdsInDraft,
    activeDiscomforts,
    equipmentFilter = 'all',
    query = '',
  } = params;

  const normQuery = normalizeText(query);
  const srcPrimary = new Set(sourceExercise.primarySubgroups ?? []);
  const srcSecondary = new Set(sourceExercise.secondarySubgroups ?? []);
  const existingCatalogNames = new Set(catalog.map((e) => normalizeText(e.name)));

  const catalogCandidates: SubstituteCatalogCandidate[] = [];

  for (const ex of catalog) {
    if (ex.archived || ex.id === sourceExercise.id) continue;

    let preferredEquipment: ExerciseEquipment | null = ex.equipment;
    if (equipmentFilter !== 'all') {
      const matchesFixed = ex.equipment === equipmentFilter;
      const matchesMulti =
        ex.equipment === null && ex.byEquipment.some((b) => b.equipment === equipmentFilter);
      if (!matchesFixed && !matchesMulti) continue;
      if (matchesMulti) preferredEquipment = equipmentFilter;
    }

    const matchesQuery = !normQuery || normalizeText(ex.name).includes(normQuery);
    if (!matchesQuery) continue;

    if (!normQuery && exerciseIdsInDraft?.has(ex.id)) continue;

    const candPrimary = ex.primarySubgroups ?? [];
    const candSecondary = ex.secondarySubgroups ?? [];
    const sharedPrimaryCount = candPrimary.filter((sg) => srcPrimary.has(sg)).length;
    const sharedCrossCount =
      candSecondary.filter((sg) => srcPrimary.has(sg)).length +
      candPrimary.filter((sg) => srcSecondary.has(sg)).length;
    const sameMuscleGroup = ex.muscleGroup === sourceExercise.muscleGroup;

    if (!normQuery && sharedPrimaryCount === 0 && sharedCrossCount === 0 && !sameMuscleGroup) {
      continue;
    }

    const hasHistory = ex.workoutCount > 0 || ex.previousSession != null;
    const matchedDiscomforts = findDiscomfortHitsForSubgroups(candPrimary, activeDiscomforts);
    const equipBonus =
      sourceExercise.equipment != null && ex.equipment !== sourceExercise.equipment ? 10 : 0;

    const score =
      sharedPrimaryCount * 100 +
      sharedCrossCount * 35 +
      (sameMuscleGroup ? 25 : 0) +
      (hasHistory ? 30 : 0) +
      equipBonus +
      resolveDiscomfortPenalty(matchedDiscomforts);

    catalogCandidates.push({
      exercise: ex,
      preferredEquipment,
      score,
      sharedPrimaryCount,
      sharedCrossCount,
      sameMuscleGroup,
      hasHistory,
      matchedDiscomforts,
    });
  }

  catalogCandidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.exercise.workoutCount - a.exercise.workoutCount ||
      a.exercise.name.localeCompare(b.exercise.name)
  );

  const libraryCandidates: SubstituteLibraryCandidate[] = [];
  if (srcPrimary.size > 0) {
    for (const item of library) {
      const enEntry = EXERCISE_LIBRARY_EN[item.slug];
      if (existingCatalogNames.has(normalizeText(item.name))) continue;
      if (enEntry && existingCatalogNames.has(normalizeText(enEntry.name))) continue;
      if (equipmentFilter !== 'all' && item.equipment !== equipmentFilter) continue;
      if (
        normQuery &&
        !normalizeText(item.name).includes(normQuery) &&
        !(enEntry && normalizeText(enEntry.name).includes(normQuery))
      ) {
        continue;
      }

      const sharedPrimaryCount = item.primarySubgroups.filter((sg) => srcPrimary.has(sg)).length;
      if (sharedPrimaryCount === 0) continue;

      const hits = findDiscomfortHitsForSubgroups(item.primarySubgroups, activeDiscomforts);
      if (hits.some((h) => h.severity >= 2)) continue;

      const equipBonus =
        sourceExercise.equipment != null && item.equipment !== sourceExercise.equipment ? 10 : 0;

      libraryCandidates.push({
        item,
        sharedPrimaryCount,
        score: sharedPrimaryCount * 100 + equipBonus,
      });
    }

    libraryCandidates.sort(
      (a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name)
    );
  }

  return {
    catalogCandidates,
    libraryCandidates: libraryCandidates.slice(0, 4),
  };
}

/**
 * Sustituye un ejercicio en un borrador activo de fuerza:
 * - Si hay 0 series completadas: reemplaza el bloque completo en `blockIndex`.
 * - Si ya hay k >= 1 series completadas: conserva esas k series e inserta debajo
 *   el ejercicio sustituto con las series restantes pendientes.
 */
export function applyExerciseSubstitutionToDraft(params: {
  draft: SharedActiveWorkoutDraft;
  blockIndex: number;
  replacementExercise: FitnessExerciseDTO;
  preferredEquipment?: ExerciseEquipment | null;
  makeUid: () => string;
  nowMs?: number;
}): SharedActiveWorkoutDraft {
  const {
    draft,
    blockIndex,
    replacementExercise,
    preferredEquipment,
    makeUid,
    nowMs = Date.now(),
  } = params;

  const origBlock = draft.blocks[blockIndex];
  if (!origBlock) return draft;

  const resolvedEquip = preferredEquipment ?? replacementExercise.equipment ?? null;
  const equipStats = resolvedEquip
    ? replacementExercise.byEquipment.find((b) => b.equipment === resolvedEquip) ?? null
    : null;
  const prevSets =
    equipStats?.previousSession?.sets ??
    (replacementExercise.equipment || replacementExercise.byEquipment.length === 0
      ? replacementExercise.previousSession?.sets ?? []
      : []);

  const loadMode = replacementExercise.loadMode ?? 'weight';
  const defaultLoadLabel =
    loadMode === 'options' ? (replacementExercise.loadOptions[0] ?? null) : null;

  const completedSets = origBlock.sets.filter((s) => s.isCompleted);
  const origWorkingSetsCount =
    origBlock.sets.filter((s) => s.setType !== 'warmup').length || Math.max(1, origBlock.sets.length);
  const completedWorkingCount = completedSets.filter((s) => s.setType !== 'warmup').length;

  const targetCount =
    completedSets.length === 0
      ? origWorkingSetsCount
      : Math.max(1, origWorkingSetsCount - completedWorkingCount);

  let replacementSets: SharedDraftSetRow[] = buildInitialSetsForExercise({
    prevSets,
    fallbackCount: targetCount,
    fallbackReps: origBlock.defaultReps ?? 8,
    loadMode,
    defaultLoadLabel,
    suggestedTarget: null,
    makeUid,
  }).map((row) => ({ ...row, updatedAtMs: nowMs }));

  if (draft.isDeload) {
    replacementSets = replacementSets.map((row) =>
      applyDeloadToPendingSet({
        row,
        loadMode,
        equipment: resolvedEquip,
        nowMs,
      })
    );
  }

  const newBlock: SharedDraftExerciseBlock = {
    uid: makeUid(),
    exerciseId: replacementExercise.id,
    equipment: resolvedEquip,
    targetHint: draft.isDeload ? `${targetCount} · RIR 3+` : null,
    defaultReps: origBlock.defaultReps ?? null,
    routineItemNotes: null,
    blockNote: '',
    suggestedTarget: null,
    sets: replacementSets,
    updatedAtMs: nowMs,
  };

  const deletedUids = [...(draft.deletedItemUids ?? [])];
  const nextBlocks = [...draft.blocks];

  if (completedSets.length === 0) {
    if (origBlock.uid) deletedUids.push(origBlock.uid);
    for (const s of origBlock.sets) deletedUids.push(s.uid);
    nextBlocks[blockIndex] = newBlock;
  } else {
    for (const s of origBlock.sets) {
      if (!s.isCompleted) deletedUids.push(s.uid);
    }
    nextBlocks[blockIndex] = {
      ...origBlock,
      sets: completedSets,
      updatedAtMs: nowMs,
    };
    nextBlocks.splice(blockIndex + 1, 0, newBlock);
  }

  const uniqueDeleted = Array.from(new Set(deletedUids)).slice(-200);

  return {
    ...draft,
    blocks: nextBlocks,
    deletedItemUids: uniqueDeleted.length > 0 ? uniqueDeleted : undefined,
    metaUpdatedAtMs: nowMs,
    structureUpdatedAtMs: nowMs,
  };
}

function findFirstWorkingWeightKg(block: SharedDraftExerciseBlock): number | null {
  for (const s of block.sets) {
    if (s.setType === 'warmup') continue;
    const w = parseDecimal(s.weightInput);
    if (w != null && w > 0) return w;
  }
  return null;
}

/**
 * Determina si procede ofrecer el botón rápido `+ Series de calentamiento` en este bloque:
 * solo primer bloque del grupo muscular en la sesión, modo peso, sin warmups/completadas
 * y con peso objetivo >= 20 kg (>= 12 kg en mancuernas).
 */
export function canSuggestWarmupSets(params: {
  blocks: ReadonlyArray<SharedDraftExerciseBlock>;
  blockIndex: number;
  exerciseMap: ReadonlyMap<number, Pick<FitnessExerciseDTO, 'loadMode' | 'equipment' | 'muscleGroup'>>;
}): boolean {
  const { blocks, blockIndex, exerciseMap } = params;
  const block = blocks[blockIndex];
  if (!block) return false;

  const ex = exerciseMap.get(block.exerciseId);
  if (!ex || (ex.loadMode ?? 'weight') !== 'weight') return false;
  if (block.sets.some((s) => s.setType === 'warmup' || s.isCompleted)) return false;

  for (let i = 0; i < blockIndex; i += 1) {
    const prevEx = exerciseMap.get(blocks[i]!.exerciseId);
    if (prevEx && prevEx.muscleGroup === ex.muscleGroup) {
      return false;
    }
  }

  const workingWeight = findFirstWorkingWeightKg(block);
  if (workingWeight == null) return false;

  const effEquip = block.equipment ?? ex.equipment ?? null;
  return effEquip === 'dumbbell' ? workingWeight >= 12 : workingWeight >= 20;
}

function roundWarmupWeight(
  rawWeight: number,
  workingWeight: number,
  equipment: ExerciseEquipment | null
): number {
  if (equipment === 'dumbbell') {
    const step = workingWeight >= 16 ? 2 : 1;
    return Math.max(step === 2 ? 2 : 1, roundToStep(rawWeight, step));
  }
  if (equipment === 'barbell') {
    const rounded = roundToStep(rawWeight, 2.5);
    return workingWeight >= 25 ? Math.max(20, rounded) : Math.max(2.5, rounded);
  }
  return Math.max(2.5, roundToStep(rawWeight, 2.5));
}

/**
 * Construye 2 o 3 series `warmup` (C) escalonadas por debajo del peso efectivo `W`,
 * evitando duplicados o pesos >= W.
 */
export function buildWarmupSetsForBlock(params: {
  block: SharedDraftExerciseBlock;
  exercise: Pick<FitnessExerciseDTO, 'loadMode' | 'equipment'> | undefined;
  makeUid: () => string;
  nowMs?: number;
}): SharedDraftSetRow[] {
  const { block, exercise, makeUid, nowMs = Date.now() } = params;
  const workingWeight = findFirstWorkingWeightKg(block);
  if (workingWeight == null || !exercise || (exercise.loadMode ?? 'weight') !== 'weight') {
    return [];
  }

  const effEquip = block.equipment ?? exercise.equipment ?? null;
  const scheme =
    effEquip !== 'dumbbell' && workingWeight >= 60
      ? [
          { pct: 0.5, reps: 8 },
          { pct: 0.7, reps: 5 },
          { pct: 0.85, reps: 2 },
        ]
      : [
          { pct: 0.55, reps: 8 },
          { pct: 0.75, reps: 4 },
        ];

  const usedWeights = new Set<number>();
  const warmupSets: SharedDraftSetRow[] = [];

  for (const step of scheme) {
    const weightKg = roundWarmupWeight(workingWeight * step.pct, workingWeight, effEquip);
    if (weightKg >= workingWeight || usedWeights.has(weightKg)) continue;
    usedWeights.add(weightKg);
    warmupSets.push({
      uid: makeUid(),
      setType: 'warmup',
      weightInput: formatKg(weightKg),
      loadLabel: null,
      repsInput: formatReps(step.reps),
      rirInput: '',
      isCompleted: false,
      updatedAtMs: nowMs,
    });
  }

  return warmupSets;
}
