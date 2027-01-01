import crypto from 'node:crypto';
import type Database from 'better-sqlite3';
import { normalizeClimbingColors, normalizeManualClimbingGrade } from '../../../shared/climbing.js';
import {
  buildInitialSetsForExercise,
  computeTargetDefaultReps,
  mergeLiveWorkoutDrafts,
  parseDecimal,
  parseReps,
  toDraftClimbingPlan,
} from '../../../shared/live-workout.js';
import { applyDeloadToStrengthDraft } from '../../../shared/workout-deload.js';
import type {
  CoachExerciseTargetDTO,
  ExerciseEquipment,
  FitnessExerciseDTO,
  LiveExerciseLiteDTO,
  LiveWorkoutStateDTO,
  LiveWorkoutUpdatedBy,
  SharedActiveWorkoutDraft,
  SharedDraftExerciseBlock,
  SharedDraftSuggestedTarget,
  WearPairingCodeDTO,
  WorkoutPerceivedDifficulty,
  WorkoutSetType,
} from '../../../shared/types.js';
import { getTodayIsoMadrid, nowUnix } from '../../utils/time.js';
import type { FitnessService } from '../fitness.js';
import type { CreateWorkoutInput } from './workouts.js';
import type { HealthCoachService } from '../health-coach/service.js';
import type { SettingsService } from '../settings.js';

interface LiveWorkoutStateRow {
  id: number;
  client_request_id: string | null;
  revision: number;
  draft_json: string | null;
  updated_at: number;
  updated_by: string;
}

interface PairingCodeState {
  code: string;
  expiresAt: number;
  failedAttempts: number;
}

const WEAR_PAIRING_TTL_SECONDS = 300;
const WEAR_PAIRING_MAX_ATTEMPTS = 5;

function makeLiveUid(prefix = 'lw'): string {
  return `${prefix}_${nowUnix().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
}

function makeClientRequestId(): string {
  return `wk_${nowUnix().toString(36)}_${crypto.randomBytes(5).toString('hex')}`;
}

function toExerciseLite(ex: FitnessExerciseDTO): LiveExerciseLiteDTO {
  return {
    id: ex.id,
    name: ex.name,
    muscleGroup: ex.muscleGroup,
    equipment: ex.equipment,
    loadMode: ex.loadMode,
    loadUnit: ex.loadUnit,
    loadOptions: ex.loadOptions,
    notes: ex.notes,
    best1RmKg: ex.best1RmKg,
    previousSession: ex.previousSession,
    byEquipment: ex.byEquipment,
  };
}

function toDraftSuggestedTarget(t: CoachExerciseTargetDTO): SharedDraftSuggestedTarget {
  return {
    recommendedWeightKg: t.recommendedWeightKg,
    recommendedReps: t.recommendedReps,
    recommendedRir: t.recommendedRir,
    progressionAction: t.progressionAction,
    rationale: t.rationale,
    lastEquipment: t.lastEquipment ?? null,
  };
}

function safeParseDraft(raw: string | null | undefined): SharedActiveWorkoutDraft | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as SharedActiveWorkoutDraft;
    if (!parsed || typeof parsed.name !== 'string' || !Array.isArray(parsed.blocks)) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export class LiveWorkoutValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LiveWorkoutValidationError';
  }
}

export class LiveWorkoutService {
  private pairingCode: PairingCodeState | null = null;

  constructor(
    private readonly sqlite: Database.Database,
    private readonly fitness: FitnessService,
    private readonly settings: SettingsService,
    private readonly healthCoach: HealthCoachService,
    private readonly timeZone: string
  ) {}

  private readRow(): LiveWorkoutStateRow | null {
    const row = this.sqlite
      .prepare('SELECT * FROM live_workout_state WHERE id = 1 LIMIT 1')
      .get() as LiveWorkoutStateRow | undefined;
    return row ?? null;
  }

  private resolveExercisesForDraft(draft: SharedActiveWorkoutDraft | null): LiveExerciseLiteDTO[] {
    if (!draft || draft.blocks.length === 0) return [];
    const needed = new Set<number>(draft.blocks.map((b) => b.exerciseId));
    return this.fitness
      .listExercises(true, { exerciseIds: [...needed] })
      .map(toExerciseLite);
  }

  getState(sinceRevision?: number): LiveWorkoutStateDTO {
    const row = this.readRow();
    if (!row) {
      return {
        revision: 0,
        updatedAt: 0,
        updatedBy: 'web',
        ...(sinceRevision === 0 ? { unchanged: true } : {}),
        draft: null,
        exercises: [],
      };
    }

    const updatedBy: LiveWorkoutUpdatedBy = row.updated_by === 'wear' ? 'wear' : 'web';
    if (sinceRevision !== undefined && sinceRevision === row.revision) {
      return {
        revision: row.revision,
        updatedAt: row.updated_at,
        updatedBy,
        unchanged: true,
        draft: null,
        exercises: [],
      };
    }

    const draft = safeParseDraft(row.draft_json);
    return {
      revision: row.revision,
      updatedAt: row.updated_at,
      updatedBy,
      draft,
      exercises: this.resolveExercisesForDraft(draft),
    };
  }

  putState(params: {
    draft: SharedActiveWorkoutDraft | null;
    baseRevision?: number;
    source: LiveWorkoutUpdatedBy;
    forceReplace?: boolean;
    expectedClientRequestId?: string | null;
  }): LiveWorkoutStateDTO {
    if (params.draft?.editingWorkoutId != null) {
      throw new LiveWorkoutValidationError(
        'No se sincronizan ediciones históricas en la sesión en vivo'
      );
    }

    const normalizedIncoming: SharedActiveWorkoutDraft | null = params.draft
      ? {
          ...params.draft,
          clientRequestId:
            params.draft.clientRequestId && params.draft.clientRequestId.trim().length >= 8
              ? params.draft.clientRequestId.trim()
              : makeClientRequestId(),
          sessionKind:
            params.draft.sessionKind === 'indoor_climbing' ? 'indoor_climbing' : 'strength',
          editingWorkoutId: null,
        }
      : null;

    let skippedWrite = false;
    this.sqlite.transaction(() => {
      const current = this.readRow();
      const currentRevision = current?.revision ?? 0;
      const currentDraft = safeParseDraft(current?.draft_json);
      const baseRevision = params.baseRevision ?? 0;
      const ts = nowUnix();
      const expectedClearId = params.expectedClientRequestId?.trim() || null;

      let nextDraft: SharedActiveWorkoutDraft | null;
      if (normalizedIncoming === null) {
        if (
          expectedClearId &&
          currentDraft !== null &&
          currentDraft.clientRequestId !== expectedClearId
        ) {
          // No borrar una sesión distinta más nueva en el servidor
          skippedWrite = true;
          return;
        }
        if (
          !params.forceReplace &&
          baseRevision < currentRevision &&
          currentDraft !== null &&
          currentDraft.clientRequestId
        ) {
          // Mantener sesión más reciente si el cliente llevaba una revisión antigua sin incrementar revision
          skippedWrite = true;
          return;
        }
        nextDraft = null;
      } else {
        if (normalizedIncoming.clientRequestId && normalizedIncoming.editingWorkoutId == null) {
          const alreadySaved = this.sqlite
            .prepare('SELECT 1 FROM fitness_workouts WHERE client_request_id = ? LIMIT 1')
            .get(normalizedIncoming.clientRequestId);
          if (alreadySaved) {
            // No resucitar una sesión que ya fue guardada en fitness_workouts (ni con forceReplace)
            skippedWrite = true;
            return;
          }
        }
        if (!params.forceReplace && baseRevision < currentRevision) {
          if (currentDraft === null) {
            // La sesión se cerró/descartó en el servidor; evitar resurrección por PUT obsoleto
            skippedWrite = true;
            return;
          }
          if (currentDraft.clientRequestId !== normalizedIncoming.clientRequestId) {
            // Hay otra sesión activa distinta más reciente; no sobrescribir
            skippedWrite = true;
            return;
          }
          nextDraft = mergeLiveWorkoutDrafts(currentDraft, normalizedIncoming);
        } else if (
          !params.forceReplace &&
          currentDraft &&
          currentDraft.clientRequestId === normalizedIncoming.clientRequestId
        ) {
          nextDraft = mergeLiveWorkoutDrafts(currentDraft, normalizedIncoming);
        } else {
          nextDraft = normalizedIncoming;
        }
      }

      const nextRevision = currentRevision + 1;
      const nextClientReqId = nextDraft?.clientRequestId ?? null;
      const nextJson = nextDraft ? JSON.stringify(nextDraft) : null;

      this.sqlite
        .prepare(
          `INSERT INTO live_workout_state (id, client_request_id, revision, draft_json, updated_at, updated_by)
           VALUES (1, ?, ?, ?, ?, ?)
           ON CONFLICT(id) DO UPDATE SET
             client_request_id = excluded.client_request_id,
             revision = excluded.revision,
             draft_json = excluded.draft_json,
             updated_at = excluded.updated_at,
             updated_by = excluded.updated_by`
        )
        .run(nextClientReqId, nextRevision, nextJson, ts, params.source);
    })();

    void skippedWrite;
    return this.getState();
  }

  clearIfMatchesClientRequestId(
    clientRequestId: string | null | undefined,
    source: LiveWorkoutUpdatedBy = 'web'
  ): boolean {
    if (!clientRequestId || !clientRequestId.trim()) return false;
    const normalizedId = clientRequestId.trim();

    let cleared = false;
    this.sqlite.transaction(() => {
      const current = this.readRow();
      if (!current || !current.draft_json) return;
      if (current.client_request_id !== normalizedId) return;

      this.sqlite
        .prepare(
          `UPDATE live_workout_state
           SET client_request_id = NULL,
               draft_json = NULL,
               revision = revision + 1,
               updated_at = ?,
               updated_by = ?
           WHERE id = 1`
        )
        .run(nowUnix(), source);
      cleared = true;
    })();
    return cleared;
  }

  startLiveWorkout(params: {
    sessionKind: 'strength' | 'indoor_climbing';
    routineId?: number | null;
    isDeload?: boolean;
    source: LiveWorkoutUpdatedBy;
  }): LiveWorkoutStateDTO {
    const todayIso = getTodayIsoMadrid(new Date(), this.timeZone);
    const startedAt = nowUnix();
    const nowMs = Date.now();
    const clientRequestId = makeClientRequestId();

    if (params.sessionKind === 'indoor_climbing') {
      let briefing = null;
      try {
        briefing = this.healthCoach.getPreWorkoutBriefing(null, 'indoor_climbing');
      } catch {
        briefing = null;
      }

      const draft: SharedActiveWorkoutDraft = {
        clientRequestId,
        sessionKind: 'indoor_climbing',
        editingWorkoutId: null,
        routineId: null,
        name: 'Escalada indoor',
        dateIso: todayIso,
        startedAt,
        manualDurationInput: '',
        notes: '',
        perceivedDifficulty: null,
        preWorkout: false,
        recordItemTimestamps: true,
        blocks: [],
        climbingRoutes: [],
        climbingPlan: briefing?.climbingContext
          ? toDraftClimbingPlan(briefing.climbingContext)
          : null,
        tacticalBriefing: briefing
          ? {
              trafficLight: briefing.trafficLight,
              trafficReason: briefing.trafficReason,
              llmAdvice: briefing.llmAdvice,
            }
          : null,
        metaUpdatedAtMs: nowMs,
      };
      return this.putState({ draft, source: params.source, forceReplace: true });
    }

    const routines = this.fitness.listRoutines(false);
    let targetRoutineId = params.routineId ?? null;
    let briefing = null;

    if (!targetRoutineId) {
      try {
        briefing = this.healthCoach.getPreWorkoutBriefing(null, 'strength');
        targetRoutineId = briefing.recommendedRoutine?.id ?? null;
      } catch {
        briefing = null;
      }
    }

    const routine =
      (targetRoutineId ? routines.find((r) => r.id === targetRoutineId) : undefined) ??
      (routines.length > 0 && !params.routineId ? routines[0] : undefined);

    if (!routine) {
      throw new LiveWorkoutValidationError(
        params.routineId
          ? 'Rutina no encontrada'
          : 'No hay rutinas activas para iniciar el entrenamiento'
      );
    }

    if (!briefing || briefing.selectedRoutine?.id !== routine.id) {
      try {
        briefing = this.healthCoach.getPreWorkoutBriefing(routine.id, 'strength');
      } catch {
        briefing = null;
      }
    }

    const routineExerciseIds = Array.from(new Set(routine.items.map((it) => it.exerciseId)));
    const exerciseMap = new Map<number, FitnessExerciseDTO>(
      this.fitness.listExercises(true, { exerciseIds: routineExerciseIds }).map((ex) => [ex.id, ex])
    );
    const targetByExerciseId = new Map<number, CoachExerciseTargetDTO>(
      (briefing?.exerciseTargets ?? []).map((t) => [t.exerciseId, t])
    );

    const blocks: SharedDraftExerciseBlock[] = routine.items.map((it) => {
      const ex = exerciseMap.get(it.exerciseId);
      const loadMode = ex?.loadMode ?? it.loadMode ?? 'weight';
      const defaultLoadLabel =
        loadMode === 'options' ? (ex?.loadOptions[0] ?? it.loadOptions[0] ?? null) : null;
      const fixedEquip = ex?.equipment ?? it.equipment ?? null;
      const canUsePrev = fixedEquip !== null || (ex?.byEquipment.length ?? 0) === 0;
      const prevSets = canUsePrev ? (it.previousSession?.sets ?? ex?.previousSession?.sets ?? []) : [];
      const rawTarget = targetByExerciseId.get(it.exerciseId);
      const suggestedTarget = rawTarget ? toDraftSuggestedTarget(rawTarget) : null;
      const canApplySuggested =
        Boolean(suggestedTarget) &&
        canUsePrev &&
        (!fixedEquip ||
          !suggestedTarget!.lastEquipment ||
          suggestedTarget!.lastEquipment === fixedEquip);
      const defaultReps = computeTargetDefaultReps(it.targetRepsMin, it.targetRepsMax);
      const sets = buildInitialSetsForExercise({
        prevSets,
        fallbackCount: Math.max(1, it.targetSets),
        fallbackReps: defaultReps,
        loadMode,
        defaultLoadLabel,
        suggestedTarget: canApplySuggested ? suggestedTarget : null,
        makeUid: () => makeLiveUid('set'),
      }).map((row) => ({ ...row, updatedAtMs: nowMs }));

      return {
        uid: makeLiveUid('blk'),
        exerciseId: it.exerciseId,
        equipment: fixedEquip,
        targetHint: it.targetRepsMax
          ? `${it.targetSets}×${it.targetRepsMin}-${it.targetRepsMax}`
          : `${it.targetSets}×${it.targetRepsMin}`,
        defaultReps,
        routineItemNotes: it.notes ?? null,
        blockNote: '',
        suggestedTarget,
        sets,
        updatedAtMs: nowMs,
      };
    });

    const draft: SharedActiveWorkoutDraft = {
      clientRequestId,
      sessionKind: 'strength',
      editingWorkoutId: null,
      routineId: routine.id,
      name: routine.name,
      dateIso: todayIso,
      startedAt,
      manualDurationInput: '',
      notes: '',
      perceivedDifficulty: null,
      preWorkout: false,
      recordItemTimestamps: true,
      blocks,
      climbingRoutes: [],
      tacticalBriefing: briefing
        ? {
            trafficLight: briefing.trafficLight,
            trafficReason: briefing.trafficReason,
            llmAdvice: briefing.llmAdvice,
          }
        : null,
      metaUpdatedAtMs: nowMs,
      structureUpdatedAtMs: nowMs,
    };

    const finalDraft = params.isDeload
      ? applyDeloadToStrengthDraft(draft, exerciseMap, nowMs, () => makeLiveUid('blk'))
      : draft;

    return this.putState({ draft: finalDraft, source: params.source, forceReplace: true });
  }

  buildCreateWorkoutInput(
    draftOverride?: SharedActiveWorkoutDraft,
    perceivedDifficultyOverride?: WorkoutPerceivedDifficulty | null
  ): CreateWorkoutInput {
    const currentRow = this.readRow();
    const currentDraft = safeParseDraft(currentRow?.draft_json);
    const draft =
      draftOverride &&
      currentDraft &&
      currentDraft.clientRequestId &&
      currentDraft.clientRequestId === draftOverride.clientRequestId
        ? mergeLiveWorkoutDrafts(currentDraft, draftOverride)
        : (draftOverride ?? currentDraft);

    if (!draft) {
      throw new LiveWorkoutValidationError('No hay ningún entrenamiento activo para guardar');
    }
    if (draft.editingWorkoutId != null) {
      throw new LiveWorkoutValidationError('No se puede finalizar una edición histórica desde aquí');
    }

    const nowSec = nowUnix();
    const resolvedFinishedAt =
      typeof draft.frozenFinishedAt === 'number' && Number.isFinite(draft.frozenFinishedAt)
        ? draft.frozenFinishedAt
        : nowSec;
    const parsedManualDur = parseDecimal(draft.manualDurationInput ?? '');
    const durationMinutes =
      parsedManualDur != null && parsedManualDur >= 0
        ? Math.min(1440, Math.max(0, Math.round(parsedManualDur)))
        : typeof draft.frozenDurationMinutes === 'number' &&
            Number.isFinite(draft.frozenDurationMinutes)
          ? Math.min(1440, Math.max(1, Math.round(draft.frozenDurationMinutes)))
          : Math.min(1440, Math.max(1, Math.round((resolvedFinishedAt - draft.startedAt) / 60)));

    const perceivedDifficulty =
      perceivedDifficultyOverride !== undefined
        ? perceivedDifficultyOverride
        : (draft.perceivedDifficulty ?? null);

    const clientRequestId =
      draft.clientRequestId && draft.clientRequestId.trim().length >= 8
        ? draft.clientRequestId.trim()
        : makeClientRequestId();

    const keepTimestamps = draft.recordItemTimestamps !== false;

    if (draft.sessionKind === 'indoor_climbing') {
      const draftRoutes = draft.climbingRoutes ?? [];
      if (draftRoutes.length === 0) {
        throw new LiveWorkoutValidationError('Registra al menos una ruta de escalada antes de guardar');
      }

      const climbingRoutes = draftRoutes.map((r, idx) => {
        const colors = normalizeClimbingColors(r.colors);
        const rawGrade = r.manualGradeInput.trim();
        const manualGrade = rawGrade ? normalizeManualClimbingGrade(rawGrade) : null;
        if (rawGrade && !manualGrade) {
          throw new LiveWorkoutValidationError(`Grado inválido en la ruta ${idx + 1}: ${rawGrade}`);
        }
        if (colors.length === 0 && !manualGrade) {
          throw new LiveWorkoutValidationError(
            `Indica al menos un color o un grado válido en la ruta ${idx + 1}`
          );
        }
        return {
          routeNumber: idx + 1,
          colors,
          manualGrade,
          attempts: Math.max(1, Math.min(100, Math.round(r.attempts || 1))),
          isCompleted: r.isCompleted,
          completedAt: keepTimestamps && r.isCompleted ? (r.completedAt ?? null) : null,
          notes: r.notes.trim() || null,
        };
      });

      return {
        sessionKind: 'indoor_climbing',
        clientRequestId,
        name: draft.name.trim() || 'Escalada indoor',
        dateIso: draft.dateIso || getTodayIsoMadrid(new Date(), this.timeZone),
        startedAt: draft.startedAt,
        finishedAt: resolvedFinishedAt,
        durationMinutes,
        notes: draft.notes.trim() || null,
        perceivedDifficulty,
        preWorkout: draft.preWorkout,
        climbingRoutes,
      };
    }

    const draftExerciseIds = Array.from(new Set(draft.blocks.map((b) => b.exerciseId)));
    const exerciseMap = new Map<number, FitnessExerciseDTO>(
      this.fitness.listExercises(true, { exerciseIds: draftExerciseIds }).map((ex) => [ex.id, ex])
    );

    const allCandidateSets: Array<{
      blockIdx: number;
      exerciseId: number;
      equipment: ExerciseEquipment | null;
      setNumber: number;
      setType: WorkoutSetType;
      weightKg: number;
      loadLabel: string | null;
      reps: number;
      rir: number | null;
      isCompleted: boolean;
      completedAt: number | null;
      blockNoteNorm: string | null;
    }> = [];

    draft.blocks.forEach((block, blockIdx) => {
      const ex = exerciseMap.get(block.exerciseId);
      const loadMode = ex?.loadMode ?? 'weight';
      const resolvedEquipment = block.equipment ?? ex?.equipment ?? null;
      const hasValidReps = block.sets.some((s) => parseReps(s.repsInput) > 0);
      if (ex && ex.equipment === null && !resolvedEquipment && hasValidReps) {
        throw new LiveWorkoutValidationError(`Selecciona el equipamiento para «${ex.name}»`);
      }

      const blockNoteNorm = block.blockNote?.trim() || null;
      block.sets.forEach((s, idx) => {
        const weightKg =
          loadMode === 'weight' || loadMode === 'assisted' || loadMode === 'custom_number'
            ? (parseDecimal(s.weightInput) ?? 0)
            : 0;
        const reps = parseReps(s.repsInput);
        const rir = parseDecimal(s.rirInput);
        const loadLabel =
          loadMode === 'options' ? (s.loadLabel ?? ex?.loadOptions[0] ?? null) : null;
        allCandidateSets.push({
          blockIdx,
          exerciseId: block.exerciseId,
          equipment: resolvedEquipment,
          setNumber: idx + 1,
          setType: s.setType,
          weightKg: Math.max(0, weightKg),
          loadLabel,
          reps,
          rir: rir !== null ? Math.max(0, Math.min(10, rir)) : null,
          isCompleted: s.isCompleted,
          completedAt: keepTimestamps && s.isCompleted ? (s.completedAt ?? null) : null,
          blockNoteNorm,
        });
      });
    });

    const completedSets = allCandidateSets.filter((s) => s.isCompleted && s.reps > 0);
    const rawFallbackSets =
      completedSets.length > 0
        ? completedSets
        : allCandidateSets
            .filter((s) => s.reps > 0)
            .map((s) => ({ ...s, isCompleted: true }));

    if (rawFallbackSets.length === 0) {
      throw new LiveWorkoutValidationError('Registra al menos una serie con repeticiones antes de guardar');
    }

    const blockCounters = new Map<number, number>();
    const fallbackSets = rawFallbackSets.map(({ blockIdx, blockNoteNorm, ...rest }) => {
      const idxInBlock = blockCounters.get(blockIdx) ?? 0;
      blockCounters.set(blockIdx, idxInBlock + 1);
      return {
        ...rest,
        setNumber: idxInBlock + 1,
        blockNote: idxInBlock === 0 ? blockNoteNorm : null,
      };
    });

    return {
      sessionKind: 'strength',
      routineId: draft.routineId,
      clientRequestId,
      name: draft.name.trim() || 'Entrenamiento',
      dateIso: draft.dateIso || getTodayIsoMadrid(new Date(), this.timeZone),
      startedAt: draft.startedAt,
      finishedAt: resolvedFinishedAt,
      durationMinutes,
      notes: draft.notes.trim() || null,
      perceivedDifficulty,
      preWorkout: draft.preWorkout,
      isDeload: Boolean(draft.isDeload),
      sets: fallbackSets,
    };
  }

  // ==========================================
  // Wear OS 6-Digit Pairing Code (In-Memory)
  // ==========================================

  issueWearPairingCode(): WearPairingCodeDTO {
    if (!this.settings.getExternalApiToken()) {
      this.settings.rotateExternalApiToken();
    }
    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    const expiresAt = nowUnix() + WEAR_PAIRING_TTL_SECONDS;
    this.pairingCode = {
      code,
      expiresAt,
      failedAttempts: 0,
    };
    return {
      code,
      expiresAt,
      ttlSeconds: WEAR_PAIRING_TTL_SECONDS,
    };
  }

  redeemWearPairingCode(candidate: string): string | null {
    const active = this.pairingCode;
    if (!active) return null;

    if (nowUnix() > active.expiresAt) {
      this.pairingCode = null;
      return null;
    }

    const expectedBuf = Buffer.from(active.code, 'utf-8');
    const candidateBuf = Buffer.from(candidate.trim(), 'utf-8');
    const match =
      expectedBuf.length === candidateBuf.length &&
      crypto.timingSafeEqual(expectedBuf, candidateBuf);

    if (!match) {
      active.failedAttempts += 1;
      if (active.failedAttempts >= WEAR_PAIRING_MAX_ATTEMPTS) {
        this.pairingCode = null;
      }
      return null;
    }

    this.pairingCode = null;
    const token = this.settings.getExternalApiToken();
    return token || null;
  }
}
