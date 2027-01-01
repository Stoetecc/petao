import { useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import type {
  CoachExerciseTargetDTO,
  CoachPreWorkoutBriefingDTO,
  ExerciseEquipment,
  FitnessExerciseDTO,
  FitnessOverviewDTO,
  FitnessRoutineDTO,
  FitnessWorkoutDTO,
} from '../../../shared/types.js';
import {
  buildInitialSetsForExercise,
  computeTargetDefaultReps,
  type DraftExerciseBlock,
  type DraftSetRow,
  resolveNumericWeightInput,
  toDraftClimbingPlan,
} from '../../lib/active-workout.js';
import { applyDeloadToStrengthDraft } from '../../../shared/workout-deload.js';
import { getActiveWorkoutDraft, useActiveWorkoutDraft } from '../../lib/active-workout-store.js';
import { apiFetch } from '../../lib/api.js';
import { t } from '../../i18n/index.js';
import {
  makeUid,
  makeWorkoutRequestId,
  SECTION_PATHS,
  todayLocalIso,
  toDraftSuggestedTarget,
} from '../../lib/fitness-constants.js';

/** Agrupa las series de una sesión previa en bloques de ejercicio por (exerciseId, equipment) listos para repetir el entreno. */
export function buildRepeatedStrengthBlocks(
  sets: FitnessWorkoutDTO['sets'],
  exerciseMap: ReadonlyMap<number, FitnessExerciseDTO>,
  uidFn: () => string = makeUid
): DraftExerciseBlock[] {
  const byExEquip = new Map<
    string,
    { exerciseId: number; equipment: ExerciseEquipment | null; sets: DraftSetRow[] }
  >();
  for (const s of sets) {
    const ex = exerciseMap.get(s.exerciseId);
    const loadMode = ex?.loadMode ?? s.loadMode ?? 'weight';
    const equip = s.equipment ?? ex?.equipment ?? null;
    const key = `${s.exerciseId}::${equip ?? ''}`;
    let group = byExEquip.get(key);
    if (!group) {
      group = { exerciseId: s.exerciseId, equipment: equip, sets: [] };
      byExEquip.set(key, group);
    }
    group.sets.push({
      uid: uidFn(),
      setType: s.setType,
      weightInput: resolveNumericWeightInput(s.weightKg, loadMode),
      loadLabel: loadMode === 'options' ? (s.loadLabel ?? ex?.loadOptions[0] ?? null) : null,
      repsInput: String(Number(s.reps.toFixed(1))),
      rirInput: s.rir != null ? String(s.rir) : '',
      isCompleted: false,
    });
  }

  return Array.from(byExEquip.values()).map((g) => ({
    uid: uidFn(),
    exerciseId: g.exerciseId,
    equipment: g.equipment,
    targetHint: null,
    defaultReps: null,
    sets: g.sets,
  }));
}

export function useWorkoutLauncher(exercises?: ReadonlyArray<FitnessExerciseDTO>) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [draft, setDraft] = useActiveWorkoutDraft();
  const startingRoutineRef = useRef(false);
  const startingClimbingRef = useRef(false);

  const exerciseMap = useMemo(() => {
    const map = new Map<number, FitnessExerciseDTO>();
    const source =
      exercises ??
      qc
        .getQueriesData<FitnessOverviewDTO>({ queryKey: ['fitness-overview'] })
        .map(([, val]) => val?.exercises)
        .find((list) => Array.isArray(list)) ??
      [];
    for (const ex of source) {
      map.set(ex.id, ex);
    }
    return map;
  }, [exercises, qc]);

  const getCachedRoutineBriefing = (routineId: number): CoachPreWorkoutBriefingDTO | null => {
    const cachedByRoutine = qc.getQueryData<CoachPreWorkoutBriefingDTO>([
      'coach-pre-workout',
      routineId,
    ]);
    if (cachedByRoutine) {
      return cachedByRoutine;
    }
    const cachedAuto = qc.getQueryData<CoachPreWorkoutBriefingDTO>(['coach-pre-workout', 'auto']);
    if (cachedAuto?.selectedRoutine?.id === routineId) {
      return cachedAuto;
    }
    return null;
  };

  const getCachedRoutineTargets = (routineId: number): CoachExerciseTargetDTO[] | null =>
    getCachedRoutineBriefing(routineId)?.exerciseTargets ?? null;

  const confirmReplaceActiveDraft = (): boolean => {
    const current = getActiveWorkoutDraft();
    if (!current) return true;
    if (typeof window === 'undefined' || typeof window.confirm !== 'function') return true;
    return window.confirm(
      t('sessions.confirmReplaceActive', {
        name: current.name || t('sessions.defaultWorkoutName'),
      })
    );
  };

  const scrollToTop = () => {
    if (typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };

  const startEmptyWorkout = () => {
    if (!confirmReplaceActiveDraft()) return;
    setDraft({
      clientRequestId: makeWorkoutRequestId(),
      sessionKind: 'strength',
      editingWorkoutId: null,
      routineId: null,
      name: t('sessions.freeWorkout'),
      dateIso: todayLocalIso(),
      startedAt: Math.floor(Date.now() / 1000),
      manualDurationInput: '',
      notes: '',
      preWorkout: false,
      blocks: [],
      climbingRoutes: [],
    });
    navigate(SECTION_PATHS.sessions);
    scrollToTop();
  };

  const startClimbingWorkout = async (preloadedBriefing?: CoachPreWorkoutBriefingDTO) => {
    if (startingClimbingRef.current) return;
    if (!confirmReplaceActiveDraft()) return;
    startingClimbingRef.current = true;
    try {
      let briefing: CoachPreWorkoutBriefingDTO | null =
        preloadedBriefing ??
        qc.getQueryData<CoachPreWorkoutBriefingDTO>(['coach-pre-workout', 'climbing']) ??
        null;
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!briefing && isOnline) {
        try {
          briefing = await qc.fetchQuery({
            queryKey: ['coach-pre-workout', 'climbing'],
            queryFn: () =>
              apiFetch<CoachPreWorkoutBriefingDTO>(
                '/api/health-coach/pre-workout?sessionKind=indoor_climbing',
                { timeoutMs: 1800 }
              ),
            staleTime: 30_000,
          });
        } catch {
          briefing = null;
        }
      }
      setDraft({
        clientRequestId: makeWorkoutRequestId(),
        sessionKind: 'indoor_climbing',
        editingWorkoutId: null,
        routineId: null,
        name: t('history.indoorClimbing'),
        dateIso: todayLocalIso(),
        startedAt: Math.floor(Date.now() / 1000),
        manualDurationInput: '',
        notes: '',
        preWorkout: false,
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
      });
      navigate(SECTION_PATHS.sessions);
      scrollToTop();
    } finally {
      startingClimbingRef.current = false;
    }
  };

  const editClimbingWorkout = (workout: FitnessWorkoutDTO) => {
    if (!confirmReplaceActiveDraft()) return;
    setDraft({
      sessionKind: 'indoor_climbing',
      editingWorkoutId: workout.id,
      routineId: null,
      name: workout.name,
      dateIso: workout.dateIso,
      startedAt: workout.startedAt,
      manualDurationInput: workout.durationMinutes > 0 ? String(workout.durationMinutes) : '',
      notes: workout.notes ?? '',
      perceivedDifficulty: workout.perceivedDifficulty ?? null,
      preWorkout: workout.preWorkout,
      blocks: [],
      climbingRoutes: workout.climbingRoutes.map((r) => ({
        uid: makeUid(),
        colors: [...r.colors],
        manualGradeInput: r.manualGrade ?? '',
        attempts: r.attempts,
        isCompleted: r.isCompleted,
        completedAt: r.completedAt ?? null,
        notes: r.notes ?? '',
      })),
    });
    navigate(SECTION_PATHS.sessions);
    scrollToTop();
  };

  const repeatClimbingWorkout = (workout: FitnessWorkoutDTO) => {
    if (!confirmReplaceActiveDraft()) return;
    setDraft({
      clientRequestId: makeWorkoutRequestId(),
      sessionKind: 'indoor_climbing',
      editingWorkoutId: null,
      routineId: null,
      name: workout.name,
      dateIso: todayLocalIso(),
      startedAt: Math.floor(Date.now() / 1000),
      manualDurationInput: '',
      notes: '',
      preWorkout: false,
      blocks: [],
      climbingRoutes: workout.climbingRoutes.map((r) => ({
        uid: makeUid(),
        colors: [...r.colors],
        manualGradeInput: r.manualGrade ?? '',
        attempts: 1,
        isCompleted: false,
        notes: r.notes ?? '',
      })),
    });
    navigate(SECTION_PATHS.sessions);
    scrollToTop();
  };

  const startFromRoutine = async (
    routine: FitnessRoutineDTO,
    preloadedTargets?: CoachExerciseTargetDTO[],
    preloadedBriefing?: CoachPreWorkoutBriefingDTO,
    opts?: { deload?: boolean }
  ) => {
    if (startingRoutineRef.current) return;
    if (!confirmReplaceActiveDraft()) return;
    startingRoutineRef.current = true;
    try {
      let briefing = preloadedBriefing ?? getCachedRoutineBriefing(routine.id);
      let targets = preloadedTargets ?? briefing?.exerciseTargets ?? null;
      const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
      if (!targets && isOnline) {
        try {
          const fetched = await qc.fetchQuery({
            queryKey: ['coach-pre-workout', routine.id],
            queryFn: () =>
              apiFetch<CoachPreWorkoutBriefingDTO>(
                `/api/health-coach/pre-workout?routineId=${routine.id}`,
                { timeoutMs: 1800 }
              ),
            staleTime: 30_000,
          });
          briefing = fetched;
          targets = fetched.exerciseTargets;
        } catch {
          targets = [];
        }
      }
      targets = targets ?? [];

      const targetByExerciseId = new Map<number, CoachExerciseTargetDTO>(
        targets.map((t) => [t.exerciseId, t])
      );

      const blocks: DraftExerciseBlock[] = routine.items.map((it) => {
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
          makeUid,
        });
        const targetHint = it.targetRepsMax
          ? `${it.targetSets} × ${it.targetRepsMin}-${it.targetRepsMax} reps`
          : `${it.targetSets} × ${it.targetRepsMin} reps`;
        return {
          uid: makeUid(),
          exerciseId: it.exerciseId,
          equipment: fixedEquip,
          targetHint,
          defaultReps,
          routineItemNotes: it.notes ?? null,
          blockNote: '',
          suggestedTarget,
          sets,
        };
      });

      const baseDraft = {
        clientRequestId: makeWorkoutRequestId(),
        sessionKind: 'strength' as const,
        editingWorkoutId: null,
        routineId: routine.id,
        name: routine.name,
        dateIso: todayLocalIso(),
        startedAt: Math.floor(Date.now() / 1000),
        notes: '',
        preWorkout: false,
        blocks,
        tacticalBriefing: briefing
          ? {
              trafficLight: briefing.trafficLight,
              trafficReason: briefing.trafficReason,
              llmAdvice: briefing.llmAdvice,
            }
          : null,
      };
      setDraft(
        opts?.deload
          ? applyDeloadToStrengthDraft(baseDraft, exerciseMap, Date.now(), makeUid)
          : baseDraft
      );
      navigate(SECTION_PATHS.sessions);
      scrollToTop();
    } finally {
      startingRoutineRef.current = false;
    }
  };

  const editStrengthWorkout = (workout: FitnessWorkoutDTO) => {
    if (!confirmReplaceActiveDraft()) return;
    const blocks: DraftExerciseBlock[] = [];
    let currentBlock: DraftExerciseBlock | null = null;
    for (const s of workout.sets) {
      const ex = exerciseMap.get(s.exerciseId);
      const loadMode = ex?.loadMode ?? s.loadMode ?? 'weight';
      const equip = s.equipment ?? ex?.equipment ?? null;
      if (
        !currentBlock ||
        currentBlock.exerciseId !== s.exerciseId ||
        currentBlock.equipment !== equip
      ) {
        currentBlock = {
          uid: makeUid(),
          exerciseId: s.exerciseId,
          equipment: equip,
          targetHint: null,
          defaultReps: null,
          blockNote: '',
          sets: [],
        };
        blocks.push(currentBlock);
      }
      if (!currentBlock.blockNote && s.blockNote && s.blockNote.trim()) {
        currentBlock.blockNote = s.blockNote.trim();
      }
      currentBlock.sets.push({
        uid: makeUid(),
        setType: s.setType,
        weightInput: resolveNumericWeightInput(s.weightKg, loadMode),
        loadLabel: loadMode === 'options' ? (s.loadLabel ?? ex?.loadOptions[0] ?? null) : null,
        repsInput: String(Number(s.reps.toFixed(1))),
        rirInput: s.rir != null ? String(s.rir) : '',
        isCompleted: s.isCompleted,
        completedAt: s.completedAt ?? null,
      });
    }

    setDraft({
      sessionKind: 'strength',
      editingWorkoutId: workout.id,
      routineId: workout.routineId,
      name: workout.name,
      dateIso: workout.dateIso,
      startedAt: workout.startedAt,
      manualDurationInput: workout.durationMinutes > 0 ? String(workout.durationMinutes) : '',
      notes: workout.notes ?? '',
      perceivedDifficulty: workout.perceivedDifficulty ?? null,
      alreadySyncedToHevy: workout.hevySync?.status === 'synced',
      preWorkout: workout.preWorkout,
      isDeload: Boolean(workout.isDeload),
      blocks,
      climbingRoutes: [],
    });
    navigate(SECTION_PATHS.sessions);
    scrollToTop();
  };

  const repeatPastWorkout = (workout: FitnessWorkoutDTO) => {
    if (!confirmReplaceActiveDraft()) return;
    const blocks = buildRepeatedStrengthBlocks(workout.sets, exerciseMap, makeUid);

    setDraft({
      clientRequestId: makeWorkoutRequestId(),
      sessionKind: 'strength',
      editingWorkoutId: null,
      routineId: workout.routineId,
      name: workout.name,
      dateIso: todayLocalIso(),
      startedAt: Math.floor(Date.now() / 1000),
      notes: '',
      preWorkout: false,
      blocks,
    });
    navigate(SECTION_PATHS.sessions);
    scrollToTop();
  };

  const addExerciseToDraft = (exerciseId: number) => {
    if (!draft) return;
    const ex = exerciseMap.get(exerciseId);
    const loadMode = ex?.loadMode ?? 'weight';
    const defaultLoadLabel = loadMode === 'options' ? (ex?.loadOptions[0] ?? null) : null;
    const fixedEquip = ex?.equipment ?? null;
    const canUsePrev = fixedEquip !== null || (ex?.byEquipment.length ?? 0) === 0;
    const prevSets = canUsePrev ? (ex?.previousSession?.sets ?? []) : [];
    const cachedTargets = draft.routineId != null ? getCachedRoutineTargets(draft.routineId) : null;
    const rawTarget = cachedTargets?.find((t) => t.exerciseId === exerciseId) ?? null;
    const suggestedTarget = rawTarget ? toDraftSuggestedTarget(rawTarget) : null;
    const canApplySuggested =
      Boolean(suggestedTarget) &&
      canUsePrev &&
      (!fixedEquip ||
        !suggestedTarget!.lastEquipment ||
        suggestedTarget!.lastEquipment === fixedEquip);
    const sets = buildInitialSetsForExercise({
      prevSets,
      fallbackCount: 3,
      fallbackReps: 8,
      loadMode,
      defaultLoadLabel,
      suggestedTarget: canApplySuggested ? suggestedTarget : null,
      makeUid,
    });

    setDraft({
      ...draft,
      blocks: [
        ...draft.blocks,
        {
          uid: makeUid(),
          exerciseId,
          equipment: fixedEquip,
          targetHint: null,
          defaultReps: null,
          suggestedTarget,
          sets,
        },
      ],
    });
  };

  return {
    draft,
    setDraft,
    exerciseMap,
    startEmptyWorkout,
    startClimbingWorkout,
    startFromRoutine,
    editStrengthWorkout,
    editClimbingWorkout,
    repeatClimbingWorkout,
    repeatPastWorkout,
    addExerciseToDraft,
  };
}
