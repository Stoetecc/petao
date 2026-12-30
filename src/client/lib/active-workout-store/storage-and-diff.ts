import { normalizeClimbingColors } from '../../../shared/climbing.js';
import type {
  CoachPreWorkoutLlmAdviceDTO,
  CoachReadinessTrafficLight,
  ExerciseEquipment,
  WorkoutPerceivedDifficulty,
} from '../../../shared/types.js';
import type {
  ActiveWorkoutDraft,
  DraftClimbingPlan,
  DraftSuggestedTarget,
  DraftTacticalBriefing,
} from '../active-workout.js';
import { makeWorkoutRequestId, makeUid } from '../fitness-constants.js';

export const ACTIVE_DRAFT_KEY = 'petao:active-workout-draft:v1';
export const ACTIVE_SYNC_META_KEY = 'petao:active-workout-sync-meta:v1';

export interface PersistedLiveSyncMeta {
  lastKnownRevision: number;
  pendingPushDirty: boolean;
  pendingForceReplace: boolean;
  pendingClearAtMs: number | null;
  pendingClearClientRequestId?: string | null;
}

const VALID_DIFFICULTIES = new Set<string>(['easy', 'just_right', 'hard', 'max_effort']);

export function parseDraftClimbingPlan(raw: unknown): DraftClimbingPlan | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const action = obj.progressionAction;
  if (action !== 'push' && action !== 'hold' && action !== 'deload' && action !== 'new') {
    return null;
  }
  if (
    typeof obj.recommendedMinRoutes !== 'number' ||
    typeof obj.recommendedMaxRoutes !== 'number' ||
    typeof obj.recommendedMaxAttempts !== 'number' ||
    typeof obj.climbingMusclesFreshnessPct !== 'number' ||
    typeof obj.targetSummary !== 'string' ||
    typeof obj.guidance !== 'string'
  ) {
    return null;
  }
  return {
    progressionAction: action,
    recommendedMinRoutes: obj.recommendedMinRoutes,
    recommendedMaxRoutes: obj.recommendedMaxRoutes,
    warmupColors: normalizeClimbingColors(obj.warmupColors as string[]),
    workingColors: normalizeClimbingColors(obj.workingColors as string[]),
    projectColors: normalizeClimbingColors(obj.projectColors as string[]),
    recommendedMaxAttempts: obj.recommendedMaxAttempts,
    climbingMusclesFreshnessPct: obj.climbingMusclesFreshnessPct,
    targetSummary: obj.targetSummary,
    guidance: obj.guidance,
  };
}

export function parseDraftTacticalBriefing(raw: unknown): DraftTacticalBriefing | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const light = obj.trafficLight;
  if (light !== 'green' && light !== 'amber' && light !== 'red') return null;
  if (typeof obj.trafficReason !== 'string') return null;
  let llmAdvice: CoachPreWorkoutLlmAdviceDTO | null = null;
  if (obj.llmAdvice && typeof obj.llmAdvice === 'object') {
    const adv = obj.llmAdvice as Record<string, unknown>;
    if (typeof adv.headline === 'string' && typeof adv.strategySummary === 'string') {
      llmAdvice = {
        headline: adv.headline,
        strategySummary: adv.strategySummary,
        warnings: Array.isArray(adv.warnings)
          ? adv.warnings.filter((w): w is string => typeof w === 'string')
          : [],
        adjustments: Array.isArray(adv.adjustments)
          ? adv.adjustments.filter((a): a is string => typeof a === 'string')
          : [],
      };
    }
  }
  return {
    trafficLight: light as CoachReadinessTrafficLight,
    trafficReason: obj.trafficReason,
    llmAdvice,
  };
}

function getStorage(): Storage | null {
  try {
    return typeof window !== 'undefined' ? window.localStorage : null;
  } catch {
    return null;
  }
}

export function loadDraft(): ActiveWorkoutDraft | null {
  const storage = getStorage();
  if (!storage) return null;
  try {
    const raw = storage.getItem(ACTIVE_DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveWorkoutDraft;
    if (!parsed || typeof parsed.name !== 'string' || !Array.isArray(parsed.blocks)) {
      return null;
    }
    const rawDiff = (parsed as { perceivedDifficulty?: unknown }).perceivedDifficulty;
    const perceivedDifficulty: WorkoutPerceivedDifficulty | null =
      typeof rawDiff === 'string' && VALID_DIFFICULTIES.has(rawDiff)
        ? (rawDiff as WorkoutPerceivedDifficulty)
        : null;
    const rawDeleted = (parsed as { deletedItemUids?: unknown }).deletedItemUids;
    const deletedItemUids = Array.isArray(rawDeleted)
      ? rawDeleted.filter((u): u is string => typeof u === 'string' && u.length > 0).slice(-200)
      : undefined;

    return {
      ...parsed,
      clientRequestId:
        typeof parsed.clientRequestId === 'string' && parsed.clientRequestId.trim().length >= 8
          ? parsed.clientRequestId.trim()
          : makeWorkoutRequestId(),
      sessionKind: parsed.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength',
      editingWorkoutId:
        typeof parsed.editingWorkoutId === 'number' ? parsed.editingWorkoutId : null,
      manualDurationInput:
        typeof parsed.manualDurationInput === 'string' ? parsed.manualDurationInput : '',
      perceivedDifficulty,
      alreadySyncedToHevy: Boolean((parsed as { alreadySyncedToHevy?: unknown }).alreadySyncedToHevy),
      preWorkout: Boolean((parsed as { preWorkout?: unknown }).preWorkout),
      recordItemTimestamps:
        typeof (parsed as { recordItemTimestamps?: unknown }).recordItemTimestamps === 'boolean'
          ? (parsed as { recordItemTimestamps: boolean }).recordItemTimestamps
          : undefined,
      restAlertSec:
        typeof (parsed as { restAlertSec?: unknown }).restAlertSec === 'number' &&
        Number.isFinite((parsed as { restAlertSec: number }).restAlertSec)
          ? Math.max(0, Math.min(900, Math.round((parsed as { restAlertSec: number }).restAlertSec)))
          : undefined,
      metaUpdatedAtMs:
        typeof (parsed as { metaUpdatedAtMs?: unknown }).metaUpdatedAtMs === 'number'
          ? (parsed as { metaUpdatedAtMs: number }).metaUpdatedAtMs
          : undefined,
      structureUpdatedAtMs:
        typeof (parsed as { structureUpdatedAtMs?: unknown }).structureUpdatedAtMs === 'number'
          ? (parsed as { structureUpdatedAtMs: number }).structureUpdatedAtMs
          : undefined,
      deletedItemUids: deletedItemUids && deletedItemUids.length > 0 ? deletedItemUids : undefined,
      blocks: parsed.blocks.map((b) => {
        const rawTarget = (b as { suggestedTarget?: unknown }).suggestedTarget;
        const suggestedTarget: DraftSuggestedTarget | null =
          rawTarget &&
          typeof rawTarget === 'object' &&
          typeof (rawTarget as { progressionAction?: unknown }).progressionAction === 'string' &&
          typeof (rawTarget as { rationale?: unknown }).rationale === 'string'
            ? {
                recommendedWeightKg:
                  typeof (rawTarget as { recommendedWeightKg?: unknown }).recommendedWeightKg ===
                  'number'
                    ? (rawTarget as { recommendedWeightKg: number }).recommendedWeightKg
                    : null,
                recommendedReps:
                  typeof (rawTarget as { recommendedReps?: unknown }).recommendedReps === 'number'
                    ? (rawTarget as { recommendedReps: number }).recommendedReps
                    : null,
                recommendedRir:
                  typeof (rawTarget as { recommendedRir?: unknown }).recommendedRir === 'number'
                    ? (rawTarget as { recommendedRir: number }).recommendedRir
                    : null,
                progressionAction: (rawTarget as DraftSuggestedTarget).progressionAction,
                rationale: (rawTarget as { rationale: string }).rationale,
                lastEquipment:
                  typeof (rawTarget as { lastEquipment?: unknown }).lastEquipment === 'string'
                    ? (rawTarget as { lastEquipment: ExerciseEquipment }).lastEquipment
                    : null,
              }
            : null;
        return {
          uid:
            typeof (b as { uid?: unknown }).uid === 'string' &&
            (b as { uid: string }).uid.length > 0
              ? (b as { uid: string }).uid
              : undefined,
          exerciseId: b.exerciseId,
          equipment: (b as { equipment?: ExerciseEquipment | null }).equipment ?? null,
          targetHint: b.targetHint ?? null,
          defaultReps:
            typeof (b as { defaultReps?: unknown }).defaultReps === 'number'
              ? (b as { defaultReps: number }).defaultReps
              : null,
          routineItemNotes:
            typeof (b as { routineItemNotes?: unknown }).routineItemNotes === 'string'
              ? (b as { routineItemNotes: string }).routineItemNotes
              : null,
          blockNote:
            typeof (b as { blockNote?: unknown }).blockNote === 'string'
              ? (b as { blockNote: string }).blockNote
              : undefined,
          updatedAtMs:
            typeof (b as { updatedAtMs?: unknown }).updatedAtMs === 'number'
              ? (b as { updatedAtMs: number }).updatedAtMs
              : undefined,
          suggestedTarget,
          sets: Array.isArray(b.sets)
            ? b.sets.map((row) => ({
                ...row,
                loadLabel:
                  typeof (row as { loadLabel?: unknown }).loadLabel === 'string'
                    ? (row as { loadLabel: string }).loadLabel
                    : null,
                completedAt:
                  typeof (row as { completedAt?: unknown }).completedAt === 'number'
                    ? (row as { completedAt: number }).completedAt
                    : null,
                updatedAtMs:
                  typeof (row as { updatedAtMs?: unknown }).updatedAtMs === 'number'
                    ? (row as { updatedAtMs: number }).updatedAtMs
                    : undefined,
              }))
            : [],
        };
      }),
      climbingRoutes: Array.isArray(parsed.climbingRoutes)
        ? parsed.climbingRoutes.map((r) => ({
            uid: typeof r.uid === 'string' ? r.uid : makeUid(),
            colors: normalizeClimbingColors(r.colors),
            manualGradeInput: typeof r.manualGradeInput === 'string' ? r.manualGradeInput : '',
            attempts: typeof r.attempts === 'number' && r.attempts >= 1 ? r.attempts : 1,
            isCompleted: r.isCompleted !== false,
            completedAt:
              typeof (r as { completedAt?: unknown }).completedAt === 'number'
                ? (r as { completedAt: number }).completedAt
                : null,
            notes: typeof r.notes === 'string' ? r.notes : '',
            updatedAtMs:
              typeof (r as { updatedAtMs?: unknown }).updatedAtMs === 'number'
                ? (r as { updatedAtMs: number }).updatedAtMs
                : undefined,
          }))
        : [],
      climbingPlan: parseDraftClimbingPlan((parsed as { climbingPlan?: unknown }).climbingPlan),
      tacticalBriefing: parseDraftTacticalBriefing(
        (parsed as { tacticalBriefing?: unknown }).tacticalBriefing
      ),
    };
  } catch {
    return null;
  }
}

export function saveDraft(draft: ActiveWorkoutDraft | null): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    if (!draft) {
      storage.removeItem(ACTIVE_DRAFT_KEY);
    } else {
      storage.setItem(ACTIVE_DRAFT_KEY, JSON.stringify(draft));
    }
  } catch {
    // Ignore quota or private mode errors
  }
}

export function loadSyncMeta(): PersistedLiveSyncMeta {
  const storage = getStorage();
  if (!storage) {
    return {
      lastKnownRevision: 0,
      pendingPushDirty: false,
      pendingForceReplace: false,
      pendingClearAtMs: null,
    };
  }
  try {
    const raw = storage.getItem(ACTIVE_SYNC_META_KEY);
    if (!raw) {
      return {
        lastKnownRevision: 0,
        pendingPushDirty: false,
        pendingForceReplace: false,
        pendingClearAtMs: null,
      };
    }
    const parsed = JSON.parse(raw) as Partial<PersistedLiveSyncMeta>;
    return {
      lastKnownRevision:
        typeof parsed.lastKnownRevision === 'number' && Number.isFinite(parsed.lastKnownRevision)
          ? Math.max(0, Math.floor(parsed.lastKnownRevision))
          : 0,
      pendingPushDirty: Boolean(parsed.pendingPushDirty),
      pendingForceReplace: Boolean(parsed.pendingForceReplace),
      pendingClearAtMs:
        typeof parsed.pendingClearAtMs === 'number' && Number.isFinite(parsed.pendingClearAtMs)
          ? parsed.pendingClearAtMs
          : null,
      pendingClearClientRequestId:
        typeof parsed.pendingClearClientRequestId === 'string' &&
        parsed.pendingClearClientRequestId.trim().length > 0
          ? parsed.pendingClearClientRequestId.trim()
          : null,
    };
  } catch {
    return {
      lastKnownRevision: 0,
      pendingPushDirty: false,
      pendingForceReplace: false,
      pendingClearAtMs: null,
    };
  }
}

export function saveSyncMetaToStorage(meta: PersistedLiveSyncMeta): void {
  const storage = getStorage();
  if (!storage) return;
  try {
    storage.setItem(ACTIVE_SYNC_META_KEY, JSON.stringify(meta));
  } catch {
    // Ignore quota or private mode errors
  }
}

export function computeDraftMaxTimestampMs(draft: ActiveWorkoutDraft): number {
  let maxTs = Math.max(
    draft.metaUpdatedAtMs ?? 0,
    draft.structureUpdatedAtMs ?? 0,
    draft.startedAt * 1000
  );
  for (const b of draft.blocks) {
    if (typeof b.updatedAtMs === 'number' && b.updatedAtMs > maxTs) maxTs = b.updatedAtMs;
    for (const s of b.sets) {
      if (typeof s.updatedAtMs === 'number' && s.updatedAtMs > maxTs) maxTs = s.updatedAtMs;
      if (typeof s.completedAt === 'number' && s.completedAt * 1000 > maxTs) {
        maxTs = s.completedAt * 1000;
      }
    }
  }
  for (const r of draft.climbingRoutes ?? []) {
    if (typeof r.updatedAtMs === 'number' && r.updatedAtMs > maxTs) maxTs = r.updatedAtMs;
    if (typeof r.completedAt === 'number' && r.completedAt * 1000 > maxTs) {
      maxTs = r.completedAt * 1000;
    }
  }
  return maxTs;
}

function areDraftSetsEqual(
  a: ActiveWorkoutDraft['blocks'][number]['sets'][number],
  b: ActiveWorkoutDraft['blocks'][number]['sets'][number]
): boolean {
  return (
    a.uid === b.uid &&
    a.setType === b.setType &&
    a.weightInput === b.weightInput &&
    a.repsInput === b.repsInput &&
    a.rirInput === b.rirInput &&
    (a.loadLabel ?? null) === (b.loadLabel ?? null) &&
    a.isCompleted === b.isCompleted &&
    (a.completedAt ?? null) === (b.completedAt ?? null)
  );
}

function areDraftRoutesEqual(
  a: NonNullable<ActiveWorkoutDraft['climbingRoutes']>[number],
  b: NonNullable<ActiveWorkoutDraft['climbingRoutes']>[number]
): boolean {
  if (
    a.uid !== b.uid ||
    a.manualGradeInput !== b.manualGradeInput ||
    a.attempts !== b.attempts ||
    a.isCompleted !== b.isCompleted ||
    (a.completedAt ?? null) !== (b.completedAt ?? null) ||
    a.notes !== b.notes ||
    a.colors.length !== b.colors.length
  ) {
    return false;
  }
  for (let i = 0; i < a.colors.length; i++) {
    if (a.colors[i] !== b.colors[i]) return false;
  }
  return true;
}

export function stampDraftChanges(
  prev: ActiveWorkoutDraft | null,
  next: ActiveWorkoutDraft,
  nowMs: number
): { draft: ActiveWorkoutDraft; immediate: boolean; forceReplace: boolean } {
  const isSameSession =
    Boolean(prev) &&
    prev!.editingWorkoutId == null &&
    next.editingWorkoutId == null &&
    Boolean(prev!.clientRequestId) &&
    prev!.clientRequestId === next.clientRequestId &&
    (prev!.sessionKind ?? 'strength') === (next.sessionKind ?? 'strength');

  if (!isSameSession) {
    return {
      draft: {
        ...next,
        metaUpdatedAtMs: next.metaUpdatedAtMs ?? nowMs,
        structureUpdatedAtMs: next.structureUpdatedAtMs ?? nowMs,
        blocks: next.blocks.map((b) => ({
          ...b,
          updatedAtMs: b.updatedAtMs ?? nowMs,
          sets: b.sets.map((s) => ({ ...s, updatedAtMs: s.updatedAtMs ?? nowMs })),
        })),
        climbingRoutes: (next.climbingRoutes ?? []).map((r) => ({
          ...r,
          updatedAtMs: r.updatedAtMs ?? nowMs,
        })),
      },
      immediate: true,
      forceReplace: true,
    };
  }

  const prevBlockByUid = new Map<string, ActiveWorkoutDraft['blocks'][number]>();
  const prevSetByUid = new Map<string, ActiveWorkoutDraft['blocks'][number]['sets'][number]>();
  for (const b of prev!.blocks) {
    if (typeof b.uid === 'string' && b.uid.length > 0) {
      prevBlockByUid.set(b.uid, b);
    }
    for (const s of b.sets) {
      prevSetByUid.set(s.uid, s);
    }
  }
  const prevRouteByUid = new Map<string, NonNullable<ActiveWorkoutDraft['climbingRoutes']>[number]>();
  for (const r of prev!.climbingRoutes ?? []) {
    prevRouteByUid.set(r.uid, r);
  }

  const blockSeqKey = (b: ActiveWorkoutDraft['blocks'][number]): string =>
    typeof b.uid === 'string' && b.uid.length > 0 ? `uid:${b.uid}` : `ex:${b.exerciseId}`;
  let structureChanged = prev!.blocks.length !== next.blocks.length;
  if (!structureChanged) {
    for (let bi = 0; bi < next.blocks.length; bi += 1) {
      if (blockSeqKey(prev!.blocks[bi]!) !== blockSeqKey(next.blocks[bi]!)) {
        structureChanged = true;
        break;
      }
    }
  }

  let immediate = structureChanged;
  let anyBlockChanged = structureChanged;
  const nextBlockUids = new Set<string>();
  const nextSetUids = new Set<string>();
  const nextBlocks = next.blocks.map((b, bi) => {
    const hasUid = typeof b.uid === 'string' && b.uid.length > 0;
    if (hasUid) {
      nextBlockUids.add(b.uid!);
    }
    const prevBlock = hasUid
      ? prevBlockByUid.get(b.uid!)
      : prev!.blocks[bi]?.uid == null && prev!.blocks[bi]?.exerciseId === b.exerciseId
        ? prev!.blocks[bi]
        : undefined;
    const blockMetaChanged =
      !prevBlock ||
      prevBlock.equipment !== b.equipment ||
      (prevBlock.blockNote ?? '') !== (b.blockNote ?? '') ||
      (prevBlock.routineItemNotes ?? null) !== (b.routineItemNotes ?? null) ||
      prevBlock.targetHint !== b.targetHint ||
      (prevBlock.defaultReps ?? null) !== (b.defaultReps ?? null) ||
      (prevBlock.suggestedTarget ?? null) !== (b.suggestedTarget ?? null);

    let anySetChanged = !prevBlock || prevBlock.sets.length !== b.sets.length;
    const sets = b.sets.map((s) => {
      nextSetUids.add(s.uid);
      const prevSet = prevSetByUid.get(s.uid);
      const changed = !prevSet || !areDraftSetsEqual(prevSet, s);
      if (changed) {
        anySetChanged = true;
        if (!prevSet || prevSet.isCompleted !== s.isCompleted) {
          immediate = true;
        }
        return { ...s, updatedAtMs: nowMs };
      }
      return prevSet;
    });

    if (!blockMetaChanged && !anySetChanged && prevBlock) {
      return prevBlock;
    }
    anyBlockChanged = true;
    return {
      ...b,
      updatedAtMs: blockMetaChanged ? nowMs : (b.updatedAtMs ?? nowMs),
      sets,
    };
  });

  const nextRouteUids = new Set<string>();
  let anyRouteChanged = (prev!.climbingRoutes ?? []).length !== (next.climbingRoutes ?? []).length;
  const nextRoutes = (next.climbingRoutes ?? []).map((r) => {
    nextRouteUids.add(r.uid);
    const prevRoute = prevRouteByUid.get(r.uid);
    const changed = !prevRoute || !areDraftRoutesEqual(prevRoute, r);
    if (changed) {
      anyRouteChanged = true;
      if (!prevRoute || prevRoute.isCompleted !== r.isCompleted) {
        immediate = true;
      }
      return { ...r, updatedAtMs: nowMs };
    }
    return prevRoute;
  });

  const deletedList = [...(prev!.deletedItemUids ?? []), ...(next.deletedItemUids ?? [])];
  const deletedSet = new Set(deletedList);
  for (const uid of prevBlockByUid.keys()) {
    if (!nextBlockUids.has(uid) && !deletedSet.has(uid)) {
      deletedSet.add(uid);
      deletedList.push(uid);
      immediate = true;
    }
  }
  for (const uid of prevSetByUid.keys()) {
    if (!nextSetUids.has(uid) && !deletedSet.has(uid)) {
      deletedSet.add(uid);
      deletedList.push(uid);
      immediate = true;
    }
  }
  for (const uid of prevRouteByUid.keys()) {
    if (!nextRouteUids.has(uid) && !deletedSet.has(uid)) {
      deletedSet.add(uid);
      deletedList.push(uid);
      immediate = true;
    }
  }

  const restAlertChanged = (prev!.restAlertSec ?? null) !== (next.restAlertSec ?? null);
  if (restAlertChanged) {
    immediate = true;
  }

  const metaChanged =
    prev!.name !== next.name ||
    prev!.dateIso !== next.dateIso ||
    prev!.notes !== next.notes ||
    (prev!.perceivedDifficulty ?? null) !== (next.perceivedDifficulty ?? null) ||
    prev!.preWorkout !== next.preWorkout ||
    (prev!.recordItemTimestamps ?? true) !== (next.recordItemTimestamps ?? true) ||
    (prev!.manualDurationInput ?? '') !== (next.manualDurationInput ?? '') ||
    restAlertChanged;

  return {
    draft: {
      ...next,
      metaUpdatedAtMs: metaChanged ? nowMs : (next.metaUpdatedAtMs ?? nowMs),
      structureUpdatedAtMs: structureChanged
        ? nowMs
        : (next.structureUpdatedAtMs ?? prev!.structureUpdatedAtMs),
      deletedItemUids: deletedList.length > 0 ? deletedList.slice(-200) : undefined,
      blocks: anyBlockChanged ? nextBlocks : prev!.blocks,
      climbingRoutes: anyRouteChanged ? nextRoutes : (prev!.climbingRoutes ?? []),
    },
    immediate,
    forceReplace: false,
  };
}
