import type {
  CoachPreWorkoutClimbingContextDTO,
  ExerciseLoadMode,
  SharedActiveWorkoutDraft,
  SharedDraftClimbingPlan,
  SharedDraftClimbingRoute,
  SharedDraftExerciseBlock,
  SharedDraftSetRow,
  SharedDraftSuggestedTarget,
  WorkoutSetType,
} from './types.js';

export interface CadenceItemLike {
  uid: string;
  isCompleted: boolean;
  completedAt?: number | null;
}

export interface SessionCadenceSnapshot {
  /** Timestamp unix (s) del último check verde activo en la sesión */
  anchorCompletedAt: number | null;
  /** Segundos de ciclo (descanso + ejecución) por uid de serie/ruta, filtrado a [20s, 900s] */
  cycleSecondsByUid: Record<string, number>;
  /** True si >= 3 ítems completados y >= 60% de los intervalos consecutivos son < 15s */
  likelyBatchLogged: boolean;
}

export const CADENCE_MIN_CYCLE_SEC = 20;
export const CADENCE_MAX_CYCLE_SEC = 900;
export const CADENCE_BATCH_THRESHOLD_SEC = 15;

export function computeSessionCadenceSnapshot(
  items: ReadonlyArray<CadenceItemLike>
): SessionCadenceSnapshot {
  const dated = items
    .filter(
      (item): item is CadenceItemLike & { completedAt: number } =>
        item.isCompleted &&
        typeof item.completedAt === 'number' &&
        Number.isFinite(item.completedAt) &&
        item.completedAt > 0
    )
    .sort((a, b) => a.completedAt - b.completedAt);

  if (dated.length === 0) {
    return { anchorCompletedAt: null, cycleSecondsByUid: {}, likelyBatchLogged: false };
  }

  const anchorCompletedAt = dated[dated.length - 1]!.completedAt;
  const cycleSecondsByUid: Record<string, number> = {};
  let shortIntervals = 0;
  const totalIntervals = Math.max(0, dated.length - 1);

  for (let i = 1; i < dated.length; i += 1) {
    const prev = dated[i - 1]!;
    const curr = dated[i]!;
    const delta = curr.completedAt - prev.completedAt;
    if (delta < CADENCE_BATCH_THRESHOLD_SEC) {
      shortIntervals += 1;
    }
    if (delta >= CADENCE_MIN_CYCLE_SEC && delta <= CADENCE_MAX_CYCLE_SEC) {
      cycleSecondsByUid[curr.uid] = Math.round(delta);
    }
  }

  const likelyBatchLogged =
    dated.length >= 3 && totalIntervals > 0 && shortIntervals / totalIntervals >= 0.6;

  return { anchorCompletedAt, cycleSecondsByUid, likelyBatchLogged };
}

export function formatCycleDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

export interface PreviousSessionSetLike {
  setType?: WorkoutSetType;
  weightKg: number;
  loadLabel?: string | null;
  reps: number;
  rir?: number | null;
}

/**
 * Parses a decimal input string supporting both comma and dot separators.
 */
export function parseDecimal(raw: string): number | null {
  const cleaned = raw.replace(',', '.').trim();
  if (!cleaned) return null;
  const num = Number(cleaned);
  return Number.isFinite(num) ? num : null;
}

/**
 * Formats a weight in kg up to 2 decimal places without trailing zeroes.
 */
export function formatKg(val: number): string {
  const rounded = Math.round(val * 100) / 100;
  if (Number.isInteger(rounded)) return `${rounded}`;
  return rounded.toFixed(2).replace(/\.?0+$/, '');
}

/**
 * Formats repetitions in 0.5 steps without trailing zeroes for whole numbers.
 */
export function formatReps(val: number): string {
  const rounded = Math.max(0, Math.round(val * 2) / 2);
  if (Number.isInteger(rounded)) return `${rounded}`;
  return rounded.toFixed(1);
}

/**
 * Parses a repetitions input string, clamped to [0, 5000] in 0.5-rep steps.
 */
export function parseReps(raw: string): number {
  const parsed = parseDecimal(raw) ?? 0;
  return Math.max(0, Math.min(5000, Math.round(parsed * 2) / 2));
}

/**
 * Returns true when the current reps input includes a half repetition (.5).
 */
export function hasHalfRep(raw: string): boolean {
  const val = parseReps(raw);
  return val > 0 && !Number.isInteger(val);
}

/**
 * Computes the default target reps as the rounded midpoint between min and max.
 */
export function computeTargetDefaultReps(
  targetRepsMin: number,
  targetRepsMax: number | null | undefined
): number {
  const min = Math.max(1, Math.round(targetRepsMin));
  if (targetRepsMax == null || !Number.isFinite(targetRepsMax)) {
    return min;
  }
  const max = Math.max(1, Math.round(targetRepsMax));
  return Math.max(1, Math.round((min + max) / 2));
}

/**
 * Adjusts a weight input string by deltaKg, clamped between 0 and 2000 kg.
 */
export function stepWeightInput(currentRaw: string, deltaKg: number): string {
  const current = parseDecimal(currentRaw) ?? 0;
  const next = Math.max(0, Math.min(2000, Math.round((current + deltaKg) * 100) / 100));
  return formatKg(next);
}

/**
 * Adjusts a reps input string by deltaReps (preserving .5 steps), clamped between 0 and 5000 reps.
 */
export function stepRepsInput(currentRaw: string, deltaReps: number): string {
  const current = parseReps(currentRaw);
  const next = Math.max(0, Math.min(5000, Math.round((current + deltaReps) * 2) / 2));
  return formatReps(next);
}

/**
 * Toggles a half repetition (+0.5 / -0.5) on a reps input string, clamped between 0 and 5000.
 */
export function toggleHalfRepInput(currentRaw: string): string {
  const current = parseReps(currentRaw);
  const next = !Number.isInteger(current)
    ? Math.max(0, current - 0.5)
    : Math.min(5000, current + 0.5);
  return formatReps(next);
}

/** Formatea el peso inicial de una serie según `loadMode`, permitiendo `0 kg` en ejercicios asistidos. */
export function resolveNumericWeightInput(
  weightKg: number | null | undefined,
  loadMode: ExerciseLoadMode
): string {
  const usesNumericWeight =
    loadMode === 'weight' || loadMode === 'assisted' || loadMode === 'custom_number';
  if (!usesNumericWeight || weightKg == null) return '';
  const valid = loadMode === 'assisted' ? weightKg >= 0 : weightKg > 0;
  return valid ? formatKg(weightKg) : '';
}

/**
 * Returns the heaviest working-set load in `prevSets` (or the lowest assistance
 * in `assisted` mode) for numeric load modes, or `null` for non-numeric modes
 * or when no valid working set exists.
 */
export function findTopWorkingWeight(
  prevSets: ReadonlyArray<PreviousSessionSetLike>,
  loadMode: ExerciseLoadMode
): number | null {
  const usesNumericWeight =
    loadMode === 'weight' || loadMode === 'assisted' || loadMode === 'custom_number';
  if (!usesNumericWeight) return null;

  const isAssisted = loadMode === 'assisted';
  let top: number | null = null;
  for (const prev of prevSets) {
    const setType = prev.setType ?? 'normal';
    if (setType !== 'normal' && setType !== 'failure') continue;
    const valid = isAssisted ? prev.weightKg >= 0 : prev.weightKg > 0;
    if (!valid) continue;
    if (top === null) {
      top = prev.weightKg;
    } else if (isAssisted ? prev.weightKg < top : prev.weightKg > top) {
      top = prev.weightKg;
    }
  }
  return top;
}

/**
 * Returns true if `suggestedTarget` should be applied to a previous session set:
 * only working sets (`normal`, `failure`), and for numeric modes only those matching
 * `topWorkingWeight` so ramp-up/pyramid and back-off sets preserve their previous marks.
 */
export function shouldApplySuggestedTargetToPrevSet(
  prev: PreviousSessionSetLike,
  topWorkingWeight: number | null,
  loadMode: ExerciseLoadMode
): boolean {
  const setType = prev.setType ?? 'normal';
  if (setType !== 'normal' && setType !== 'failure') return false;
  if (topWorkingWeight === null) return true;
  const valid = loadMode === 'assisted' ? prev.weightKg >= 0 : prev.weightKg > 0;
  if (!valid) return false;
  return Math.abs(prev.weightKg - topWorkingWeight) < 1e-6;
}

/**
 * Builds the initial set rows for an exercise in an active workout.
 */
export function buildInitialSetsForExercise(params: {
  prevSets: ReadonlyArray<PreviousSessionSetLike>;
  fallbackCount: number;
  fallbackReps: number;
  loadMode: ExerciseLoadMode;
  defaultLoadLabel?: string | null;
  suggestedTarget?: Pick<
    SharedDraftSuggestedTarget,
    'recommendedWeightKg' | 'recommendedReps' | 'recommendedRir'
  > | null;
  makeUid: () => string;
}): SharedDraftSetRow[] {
  const {
    prevSets,
    fallbackCount,
    fallbackReps,
    loadMode,
    defaultLoadLabel,
    suggestedTarget,
    makeUid,
  } = params;
  const usesNumericWeight =
    loadMode === 'weight' || loadMode === 'assisted' || loadMode === 'custom_number';
  const allowZeroWeight = loadMode === 'assisted';

  if (prevSets.length > 0) {
    const topWorkingWeight = suggestedTarget ? findTopWorkingWeight(prevSets, loadMode) : null;
    return prevSets.map((prev) => {
      const setType = prev.setType ?? 'normal';
      const hasPrevWeight = allowZeroWeight ? prev.weightKg >= 0 : prev.weightKg > 0;
      if (!suggestedTarget || !shouldApplySuggestedTargetToPrevSet(prev, topWorkingWeight, loadMode)) {
        return {
          uid: makeUid(),
          setType,
          weightInput: usesNumericWeight && hasPrevWeight ? formatKg(prev.weightKg) : '',
          loadLabel: loadMode === 'options' ? (prev.loadLabel ?? defaultLoadLabel ?? null) : null,
          repsInput: prev.reps > 0 ? formatReps(prev.reps) : '',
          rirInput: prev.rir != null ? String(prev.rir) : '',
          isCompleted: false,
        };
      }

      const hasSuggestedWeight =
        suggestedTarget.recommendedWeightKg != null &&
        (allowZeroWeight
          ? suggestedTarget.recommendedWeightKg >= 0
          : suggestedTarget.recommendedWeightKg > 0);
      const weightInput = usesNumericWeight
        ? hasSuggestedWeight
          ? formatKg(suggestedTarget.recommendedWeightKg!)
          : hasPrevWeight
            ? formatKg(prev.weightKg)
            : ''
        : '';

      const repsInput =
        suggestedTarget.recommendedReps != null && suggestedTarget.recommendedReps > 0
          ? formatReps(suggestedTarget.recommendedReps)
          : prev.reps > 0
            ? formatReps(prev.reps)
            : '';

      const rirInput =
        suggestedTarget.recommendedRir != null
          ? String(suggestedTarget.recommendedRir)
          : prev.rir != null
            ? String(prev.rir)
            : '';

      return {
        uid: makeUid(),
        setType,
        weightInput,
        loadLabel: loadMode === 'options' ? (prev.loadLabel ?? defaultLoadLabel ?? null) : null,
        repsInput,
        rirInput,
        isCompleted: false,
      };
    });
  }

  const count = Math.max(1, fallbackCount);
  const weightInput =
    usesNumericWeight &&
    suggestedTarget?.recommendedWeightKg != null &&
    (allowZeroWeight
      ? suggestedTarget.recommendedWeightKg >= 0
      : suggestedTarget.recommendedWeightKg > 0)
      ? formatKg(suggestedTarget.recommendedWeightKg)
      : '';
  const repsInput =
    suggestedTarget?.recommendedReps != null && suggestedTarget.recommendedReps > 0
      ? formatReps(suggestedTarget.recommendedReps)
      : String(fallbackReps);
  const rirInput =
    suggestedTarget?.recommendedRir != null ? String(suggestedTarget.recommendedRir) : '';

  return Array.from({ length: count }, () => ({
    uid: makeUid(),
    setType: 'normal',
    weightInput,
    loadLabel: loadMode === 'options' ? (defaultLoadLabel ?? null) : null,
    repsInput,
    rirInput,
    isCompleted: false,
  }));
}

/**
 * Converts a CoachPreWorkoutClimbingContextDTO into a slim SharedDraftClimbingPlan.
 */
export function toDraftClimbingPlan(
  ctx: CoachPreWorkoutClimbingContextDTO
): SharedDraftClimbingPlan {
  return {
    progressionAction: ctx.progressionAction,
    recommendedMinRoutes: ctx.recommendedMinRoutes,
    recommendedMaxRoutes: ctx.recommendedMaxRoutes,
    warmupColors: [...ctx.warmupColors],
    workingColors: [...ctx.workingColors],
    projectColors: [...ctx.projectColors],
    recommendedMaxAttempts: ctx.recommendedMaxAttempts,
    climbingMusclesFreshnessPct: ctx.climbingMusclesFreshnessPct,
    targetSummary: ctx.targetSummary,
    guidance: ctx.guidance,
  };
}

/**
 * Builds warmup route drafts from the active climbing plan's warmup colors.
 */
export function buildWarmupClimbingRoutes(
  plan: Pick<SharedDraftClimbingPlan, 'warmupColors'>,
  makeUid: () => string
): SharedDraftClimbingRoute[] {
  return plan.warmupColors.map((colorId) => ({
    uid: makeUid(),
    colors: [colorId],
    manualGradeInput: '',
    attempts: 1,
    isCompleted: false,
    notes: 'Calentamiento',
  }));
}

function mergeSets(
  serverSets: ReadonlyArray<SharedDraftSetRow>,
  incomingSets: ReadonlyArray<SharedDraftSetRow>,
  deletedSet: ReadonlySet<string>
): SharedDraftSetRow[] {
  const serverByUid = new Map<string, SharedDraftSetRow>();
  for (const s of serverSets) {
    if (!deletedSet.has(s.uid)) {
      serverByUid.set(s.uid, s);
    }
  }

  const seen = new Set<string>();
  const merged: SharedDraftSetRow[] = [];

  for (const inc of incomingSets) {
    if (deletedSet.has(inc.uid)) continue;
    seen.add(inc.uid);
    const srv = serverByUid.get(inc.uid);
    if (!srv) {
      merged.push(inc);
      continue;
    }
    const incTs = inc.updatedAtMs ?? 0;
    const srvTs = srv.updatedAtMs ?? 0;
    merged.push(srvTs > incTs ? srv : inc);
  }

  for (const srv of serverSets) {
    if (deletedSet.has(srv.uid) || seen.has(srv.uid)) continue;
    merged.push(srv);
  }

  return merged;
}

function mergeBlocks(
  serverBlocks: ReadonlyArray<SharedDraftExerciseBlock>,
  incomingBlocks: ReadonlyArray<SharedDraftExerciseBlock>,
  deletedSet: ReadonlySet<string>,
  incomingStructureNewer = true
): SharedDraftExerciseBlock[] {
  const isDeletedBlock = (b: SharedDraftExerciseBlock): boolean =>
    typeof b.uid === 'string' && b.uid.length > 0 && deletedSet.has(b.uid);

  const primaryBlocks = (incomingStructureNewer ? incomingBlocks : serverBlocks).filter(
    (b) => !isDeletedBlock(b)
  );
  const secondaryBlocks = (incomingStructureNewer ? serverBlocks : incomingBlocks).filter(
    (b) => !isDeletedBlock(b)
  );
  const usedSecondaryIndices = new Set<number>();
  const merged: SharedDraftExerciseBlock[] = [];

  const findSecondaryMatch = (prim: SharedDraftExerciseBlock, idx: number): number => {
    if (prim.uid) {
      const exactIdx = secondaryBlocks.findIndex(
        (b, si) => !usedSecondaryIndices.has(si) && b.uid === prim.uid
      );
      if (exactIdx !== -1) return exactIdx;
      return secondaryBlocks.findIndex(
        (b, si) =>
          !usedSecondaryIndices.has(si) && b.uid == null && b.exerciseId === prim.exerciseId
      );
    }
    if (
      idx < secondaryBlocks.length &&
      !usedSecondaryIndices.has(idx) &&
      secondaryBlocks[idx]!.uid == null &&
      secondaryBlocks[idx]!.exerciseId === prim.exerciseId
    ) {
      return idx;
    }
    const legacyMatch = secondaryBlocks.findIndex(
      (b, si) => !usedSecondaryIndices.has(si) && b.uid == null && b.exerciseId === prim.exerciseId
    );
    if (legacyMatch !== -1) return legacyMatch;
    return secondaryBlocks.findIndex(
      (b, si) => !usedSecondaryIndices.has(si) && b.exerciseId === prim.exerciseId
    );
  };

  primaryBlocks.forEach((prim, idx) => {
    const matchIdx = findSecondaryMatch(prim, idx);
    if (matchIdx === -1) {
      merged.push({
        ...prim,
        sets: prim.sets.filter((s) => !deletedSet.has(s.uid)),
      });
      return;
    }
    usedSecondaryIndices.add(matchIdx);
    const sec = secondaryBlocks[matchIdx]!;
    const srv = incomingStructureNewer ? sec : prim;
    const inc = incomingStructureNewer ? prim : sec;
    const incTs = inc.updatedAtMs ?? 0;
    const srvTs = srv.updatedAtMs ?? 0;
    const winner = srvTs > incTs ? srv : inc;
    const loser = srvTs > incTs ? inc : srv;

    merged.push({
      ...winner,
      uid: winner.uid ?? loser.uid,
      routineItemNotes: winner.routineItemNotes ?? loser.routineItemNotes ?? null,
      blockNote: winner.blockNote !== undefined ? winner.blockNote : loser.blockNote,
      suggestedTarget: winner.suggestedTarget ?? loser.suggestedTarget ?? null,
      sets: mergeSets(srv.sets, inc.sets, deletedSet),
    });
  });

  secondaryBlocks.forEach((sec, idx) => {
    if (usedSecondaryIndices.has(idx)) return;
    if (isDeletedBlock(sec)) return;
    const filteredSets = sec.sets.filter((s) => !deletedSet.has(s.uid));
    // No resucitar bloques vacíos si el otro lado los eliminó explícitamente
    if (filteredSets.length === 0) return;
    merged.push({
      ...sec,
      sets: filteredSets,
    });
  });

  return merged;
}

function mergeClimbingRoutes(
  serverRoutes: ReadonlyArray<SharedDraftClimbingRoute>,
  incomingRoutes: ReadonlyArray<SharedDraftClimbingRoute>,
  deletedSet: ReadonlySet<string>
): SharedDraftClimbingRoute[] {
  const serverByUid = new Map<string, SharedDraftClimbingRoute>();
  for (const r of serverRoutes) {
    if (!deletedSet.has(r.uid)) {
      serverByUid.set(r.uid, r);
    }
  }

  const seen = new Set<string>();
  const merged: SharedDraftClimbingRoute[] = [];

  for (const inc of incomingRoutes) {
    if (deletedSet.has(inc.uid)) continue;
    seen.add(inc.uid);
    const srv = serverByUid.get(inc.uid);
    if (!srv) {
      merged.push(inc);
      continue;
    }
    const incTs = inc.updatedAtMs ?? 0;
    const srvTs = srv.updatedAtMs ?? 0;
    merged.push(srvTs > incTs ? srv : inc);
  }

  for (const srv of serverRoutes) {
    if (deletedSet.has(srv.uid) || seen.has(srv.uid)) continue;
    merged.push(srv);
  }

  return merged;
}

/**
 * Fusiona dos borradores activos del mismo `clientRequestId` por `uid` de serie/ruta
 * y marcas `updatedAtMs`, preservando adiciones concurrentes y borrados explícitos.
 */
export function mergeLiveWorkoutDrafts(
  serverDraft: SharedActiveWorkoutDraft | null,
  incomingDraft: SharedActiveWorkoutDraft | null
): SharedActiveWorkoutDraft | null {
  if (!incomingDraft) return null;
  if (
    !serverDraft ||
    !serverDraft.clientRequestId ||
    !incomingDraft.clientRequestId ||
    serverDraft.clientRequestId !== incomingDraft.clientRequestId ||
    (serverDraft.sessionKind ?? 'strength') !== (incomingDraft.sessionKind ?? 'strength')
  ) {
    return incomingDraft;
  }

  const deletedMerged: string[] = [];
  const deletedSet = new Set<string>();
  for (const uid of [...(serverDraft.deletedItemUids ?? []), ...(incomingDraft.deletedItemUids ?? [])]) {
    if (!uid || deletedSet.has(uid)) continue;
    deletedSet.add(uid);
    deletedMerged.push(uid);
  }
  const boundedDeleted = deletedMerged.slice(-200);
  const effectiveDeletedSet = new Set(boundedDeleted);

  const incMetaTs = incomingDraft.metaUpdatedAtMs ?? 0;
  const srvMetaTs = serverDraft.metaUpdatedAtMs ?? 0;
  const incomingMetaNewer = incMetaTs >= srvMetaTs;
  const metaWinner = incomingMetaNewer ? incomingDraft : serverDraft;

  const incStructTs = incomingDraft.structureUpdatedAtMs ?? incomingDraft.metaUpdatedAtMs ?? 0;
  const srvStructTs = serverDraft.structureUpdatedAtMs ?? serverDraft.metaUpdatedAtMs ?? 0;
  const incomingStructureNewer = incStructTs >= srvStructTs;

  const validStartedAt = [serverDraft.startedAt, incomingDraft.startedAt].filter(
    (v) => typeof v === 'number' && Number.isFinite(v) && v > 0
  );
  const startedAt =
    validStartedAt.length > 0
      ? Math.min(...validStartedAt)
      : Math.max(serverDraft.startedAt || 0, incomingDraft.startedAt || 0);

  const resolvedIsDeload =
    metaWinner.isDeload !== undefined
      ? metaWinner.isDeload
      : incomingDraft.isDeload !== undefined
        ? incomingDraft.isDeload
        : serverDraft.isDeload;

  return {
    ...metaWinner,
    clientRequestId: incomingDraft.clientRequestId,
    sessionKind: incomingDraft.sessionKind ?? serverDraft.sessionKind ?? 'strength',
    routineId: metaWinner.routineId ?? serverDraft.routineId ?? incomingDraft.routineId ?? null,
    startedAt,
    ...(resolvedIsDeload !== undefined ? { isDeload: resolvedIsDeload } : {}),
    ...(incomingDraft.preDeloadSetsByBlockUid !== undefined ||
    serverDraft.preDeloadSetsByBlockUid !== undefined
      ? {
          preDeloadSetsByBlockUid:
            metaWinner.preDeloadSetsByBlockUid !== undefined
              ? metaWinner.preDeloadSetsByBlockUid
              : incomingDraft.preDeloadSetsByBlockUid ?? serverDraft.preDeloadSetsByBlockUid,
        }
      : {}),
    climbingPlan: incomingDraft.climbingPlan ?? serverDraft.climbingPlan ?? null,
    tacticalBriefing: incomingDraft.tacticalBriefing ?? serverDraft.tacticalBriefing ?? null,
    restAlertSec:
      metaWinner.restAlertSec !== undefined
        ? metaWinner.restAlertSec
        : incomingDraft.restAlertSec !== undefined
          ? incomingDraft.restAlertSec
          : serverDraft.restAlertSec,
    blocks: mergeBlocks(
      serverDraft.blocks ?? [],
      incomingDraft.blocks ?? [],
      effectiveDeletedSet,
      incomingStructureNewer
    ),
    climbingRoutes: mergeClimbingRoutes(
      serverDraft.climbingRoutes ?? [],
      incomingDraft.climbingRoutes ?? [],
      effectiveDeletedSet
    ),
    deletedItemUids: boundedDeleted.length > 0 ? boundedDeleted : undefined,
    metaUpdatedAtMs: Math.max(incMetaTs, srvMetaTs) || undefined,
    structureUpdatedAtMs: Math.max(incStructTs, srvStructTs) || undefined,
  };
}
