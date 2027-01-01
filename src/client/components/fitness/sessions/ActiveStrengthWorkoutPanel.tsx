import { useCallback, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Check, Clock, Feather, Search, Sparkles, Timer } from 'lucide-react';
import {
  applyDeloadToStrengthDraft,
  revertDeloadFromStrengthDraft,
} from '../../../../shared/workout-deload.js';
import {
  applyExerciseSubstitutionToDraft,
  buildWarmupSetsForBlock,
  canSuggestWarmupSets,
} from '../../../../shared/workout-substitution.js';
import { useOnlineStatus } from '../../../lib/offline-workout-queue.js';
import type {
  CoachPreWorkoutBriefingDTO,
  DailyDiscomfortMap,
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessExerciseDTO,
} from '../../../../shared/types.js';
import {
  type ActiveWorkoutDraft,
  computeLiveStrengthStats,
  computeSessionCadenceSnapshot,
  type DraftExerciseBlock,
  parseReps,
} from '../../../lib/active-workout.js';
import { formatVolume, makeUid } from '../../../lib/fitness-constants.js';
import { DateInput } from '../../DateInput.js';
import { LiveTacticalBriefingCard } from '../../health-coach/PreWorkoutBriefingCard.js';
import { useSettings } from '../../../lib/useSettings.js';
import { useI18n } from '../../../i18n/index.js';
import { AddStrengthExerciseModal } from './AddStrengthExerciseModal.js';
import { SubstituteExerciseModal } from './SubstituteExerciseModal.js';
import { ElapsedWorkoutClock } from './ElapsedWorkoutClock.js';
import { InterSetCadenceTimer } from './InterSetCadenceTimer.js';
import { LiveRestTimerBar } from './LiveRestTimerBar.js';
import {
  applyBlockEquipmentSelection,
  StrengthExerciseBlockCard,
} from './StrengthExerciseBlockCard.js';
import { StrengthWorkoutConfirmModals } from './StrengthWorkoutConfirmModals.js';
import { WorkoutPerceivedDifficultyChips } from './WorkoutPerceivedDifficultyChips.js';

export { applyBlockEquipmentSelection } from './StrengthExerciseBlockCard.js';

export interface ActiveStrengthWorkoutPanelProps {
  draft: ActiveWorkoutDraft;
  exercises: ReadonlyArray<FitnessExerciseDTO>;
  exerciseMap: ReadonlyMap<number, FitnessExerciseDTO>;
  isSaving: boolean;
  onChangeDraft: (next: ActiveWorkoutDraft | null) => void;
  onAddExercise: (exerciseId: number) => void;
  onOpenExerciseLibrary: () => void;
  onRequestCreateExercise: () => void;
  onSave: (draft: ActiveWorkoutDraft) => void;
}

export function ActiveStrengthWorkoutPanel({
  draft,
  exercises,
  exerciseMap,
  isSaving,
  onChangeDraft,
  onAddExercise,
  onOpenExerciseLibrary,
  onRequestCreateExercise,
  onSave,
}: ActiveStrengthWorkoutPanelProps) {
  const [showAddExerciseModal, setShowAddExerciseModal] = useState(false);
  const [substitutingBlockIdx, setSubstitutingBlockIdx] = useState<number | null>(null);
  const [isDateValid, setIsDateValid] = useState(true);
  const [pendingDeleteBlockIdx, setPendingDeleteBlockIdx] = useState<number | null>(null);
  const [pendingUncheckedSave, setPendingUncheckedSave] = useState<number>(0);
  const qc = useQueryClient();
  const isOnline = useOnlineStatus();
  const { t } = useI18n();

  const activeDiscomforts = useMemo<DailyDiscomfortMap | null>(() => {
    const entries = qc.getQueriesData<CoachPreWorkoutBriefingDTO>({
      queryKey: ['coach-pre-workout'],
    });
    for (const [, val] of entries) {
      if (!val || val.dateIso !== draft.dateIso) continue;
      if (val.dailyCheckin?.discomforts && Object.keys(val.dailyCheckin.discomforts).length > 0) {
        return val.dailyCheckin.discomforts;
      }
      if (val.discomfortAlerts && val.discomfortAlerts.length > 0) {
        const mapped: DailyDiscomfortMap = {};
        for (const a of val.discomfortAlerts) {
          mapped[a.zone] = a.severity;
        }
        return mapped;
      }
    }
    return null;
  }, [qc, draft.dateIso]);

  const exerciseIdsInDraft = useMemo(
    () => new Set(draft.blocks.map((b) => b.exerciseId)),
    [draft.blocks]
  );

  const handleInsertWarmupSets = useCallback(
    (blockIdx: number) => {
      const cur = draftRef.current;
      const targetBlock = cur.blocks[blockIdx];
      if (!targetBlock) return;
      const ex = exerciseMap.get(targetBlock.exerciseId);
      const warmups = buildWarmupSetsForBlock({
        block: targetBlock,
        exercise: ex,
        makeUid,
        nowMs: Date.now(),
      });
      if (warmups.length === 0) return;
      const nextBlocks = cur.blocks.map((b, idx) =>
        idx === blockIdx ? { ...b, sets: [...warmups, ...b.sets], updatedAtMs: Date.now() } : b
      );
      onChangeDraft({
        ...cur,
        blocks: nextBlocks,
        metaUpdatedAtMs: Date.now(),
        structureUpdatedAtMs: Date.now(),
      });
    },
    [exerciseMap, onChangeDraft]
  );

  const handleSubstituteSelect = useCallback(
    (replacementExercise: FitnessExerciseDTO, preferredEquipment: ExerciseEquipment | null) => {
      if (substitutingBlockIdx === null) return;
      const cur = draftRef.current;
      const nextDraft = applyExerciseSubstitutionToDraft({
        draft: cur,
        blockIndex: substitutingBlockIdx,
        replacementExercise,
        preferredEquipment,
        makeUid,
        nowMs: Date.now(),
      });
      onChangeDraft(nextDraft);
      setSubstitutingBlockIdx(null);
    },
    [substitutingBlockIdx, onChangeDraft]
  );
  const settingsQ = useSettings();
  const cadenceEnabled =
    (settingsQ.data?.workoutCadenceTimerEnabled ?? true) && draft.recordItemTimestamps !== false;

  const draftRef = useRef(draft);
  draftRef.current = draft;

  const cadence = useMemo(
    () =>
      computeSessionCadenceSnapshot(
        draft.blocks.flatMap((b) =>
          b.sets.map((s) => ({
            uid: s.uid,
            isCompleted: s.isCompleted,
            completedAt: s.completedAt,
          }))
        )
      ),
    [draft.blocks]
  );

  const handleMoveBlock = useCallback(
    (fromIdx: number, delta: -1 | 1) => {
      const cur = draftRef.current;
      const toIdx = fromIdx + delta;
      if (toIdx < 0 || toIdx >= cur.blocks.length) return;
      const next = [...cur.blocks];
      const [moved] = next.splice(fromIdx, 1);
      if (!moved) return;
      next.splice(toIdx, 0, moved);
      onChangeDraft({ ...cur, blocks: next });
    },
    [onChangeDraft]
  );

  const handleDeleteBlockDirect = useCallback(
    (blockIdx: number) => {
      const cur = draftRef.current;
      const next = cur.blocks.filter((_, i) => i !== blockIdx);
      onChangeDraft({ ...cur, blocks: next });
    },
    [onChangeDraft]
  );

  const handleSelectBlockEquipment = useCallback(
    (
      blockIdx: number,
      nextVal: string,
      exercise: FitnessExerciseDTO | undefined,
      loadMode: ExerciseLoadMode,
      defaultLoadLabel: string | null
    ) => {
      const cur = draftRef.current;
      const nextBlocks = applyBlockEquipmentSelection({
        blocks: cur.blocks,
        blockIndex: blockIdx,
        nextVal,
        exercise,
        loadMode,
        defaultLoadLabel,
        makeUid,
      });
      onChangeDraft({ ...cur, blocks: nextBlocks });
    },
    [onChangeDraft]
  );

  const handleUpdateBlock = useCallback(
    (blockIdx: number, updater: (block: DraftExerciseBlock) => DraftExerciseBlock) => {
      const cur = draftRef.current;
      const nextBlocks = cur.blocks.map((b, bi) => (bi === blockIdx ? updater(b) : b));
      onChangeDraft({ ...cur, blocks: nextBlocks });
    },
    [onChangeDraft]
  );

  const countDirtyUncheckedSets = (d: ActiveWorkoutDraft): number => {
    const hasCompleted = d.blocks.some((b) =>
      b.sets.some((s) => s.isCompleted && parseReps(s.repsInput) > 0)
    );
    if (!hasCompleted) return 0;
    let count = 0;
    for (const b of d.blocks) {
      for (const s of b.sets) {
        if (!s.isCompleted && s.dirtyByUser && parseReps(s.repsInput) > 0) {
          count += 1;
        }
      }
    }
    return count;
  };

  const handleRequestSave = () => {
    if (!isDateValid) return;
    const dirtyCount = countDirtyUncheckedSets(draft);
    if (dirtyCount > 0) {
      setPendingUncheckedSave(dirtyCount);
      return;
    }
    onSave(draft);
  };

  const handleConfirmSaveWithDirty = (includeDirty: boolean) => {
    setPendingUncheckedSave(0);
    if (!includeDirty) {
      onSave(draft);
      return;
    }
    const nowSec = Math.floor(Date.now() / 1000);
    const patched: ActiveWorkoutDraft = {
      ...draft,
      blocks: draft.blocks.map((b) => ({
        ...b,
        sets: b.sets.map((s) =>
          !s.isCompleted && s.dirtyByUser && parseReps(s.repsInput) > 0
            ? { ...s, isCompleted: true, completedAt: s.completedAt ?? nowSec }
            : s
        ),
      })),
    };
    onChangeDraft(patched);
    onSave(patched);
  };

  const liveWorkoutStats = useMemo(
    () => computeLiveStrengthStats(draft.blocks, exerciseMap),
    [draft, exerciseMap]
  );

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-emerald-500/40 px-3 pb-4 pt-0 sm:p-5 sm:pt-0 space-y-3.5 shadow-lg shadow-emerald-950/10">
      {/* Sticky live workout status, rest timer & quick save bar */}
      <div className="sticky top-[calc(3rem+env(safe-area-inset-top))] md:top-0 z-20 -mx-3 px-3 py-2 sm:-mx-5 sm:px-5 sm:py-2.5 rounded-t-2xl bg-zinc-950/95 backdrop-blur-md border-b border-emerald-500/30 space-y-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-lg bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 tabular-nums shrink-0">
              <Clock className={`w-3.5 h-3.5 text-emerald-400 ${draft.editingWorkoutId ? '' : 'animate-pulse'}`} />
              {draft.editingWorkoutId ? (
                <span>
                  {draft.manualDurationInput
                    ? `${draft.manualDurationInput} min`
                    : t('workout.strength.editingBanner')}
                </span>
              ) : (
                <ElapsedWorkoutClock
                  startedAt={draft.startedAt}
                  frozenDurationMinutes={draft.frozenDurationMinutes}
                />
              )}
            </span>
            {cadenceEnabled && cadence.anchorCompletedAt !== null && (
              <InterSetCadenceTimer
                anchorCompletedAt={cadence.anchorCompletedAt}
                itemLabel={t('workout.setOne')}
                accent="emerald"
              />
            )}
            <div className="min-w-0 text-[11px] text-zinc-400 tabular-nums truncate">
              <span className="font-semibold text-zinc-200">
                {liveWorkoutStats.completedSetsCount}/{liveWorkoutStats.totalSetsCount}
              </span>{' '}
              {t('workout.setsLabel')}
              {liveWorkoutStats.liveVolumeKg > 0 && (
                <span className="text-zinc-400">
                  {' '}
                  · {formatVolume(liveWorkoutStats.liveVolumeKg)}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving || !isDateValid || draft.blocks.length === 0}
            onClick={handleRequestSave}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-300 disabled:opacity-40 text-zinc-950 font-semibold text-xs shrink-0 touch-manipulation select-none cursor-pointer"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{isSaving ? t('workout.saving') : isOnline ? t('workout.save') : t('workout.saveOffline')}</span>
          </button>
        </div>

        <LiveRestTimerBar
          active={draft.editingWorkoutId == null}
          anchorCompletedAt={cadence.anchorCompletedAt}
          restAlertSec={draft.restAlertSec ?? 0}
          onChangeRestAlertSec={(nextSec) =>
            onChangeDraft({ ...draft, restAlertSec: nextSec, metaUpdatedAtMs: Date.now() })
          }
        />

        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <button
            type="button"
            onClick={() => {
              const cur = draftRef.current;
              if (cur.isDeload) {
                onChangeDraft(revertDeloadFromStrengthDraft(cur, Date.now(), makeUid));
              } else {
                onChangeDraft(applyDeloadToStrengthDraft(cur, exerciseMap, Date.now(), makeUid));
              }
            }}
            className={`inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg border text-[11px] font-medium transition-colors cursor-pointer touch-manipulation ${
              draft.isDeload
                ? 'bg-cyan-500/20 border-cyan-400/50 text-cyan-200'
                : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
            }`}
          >
            <Feather className="w-3.5 h-3.5 shrink-0" />
            <span>
              {draft.isDeload
                ? t('workout.strength.deloadActiveBtn')
                : t('workout.strength.deloadToggleBtn')}
            </span>
          </button>
          {draft.isDeload && (
            <span className="text-[10px] text-cyan-300/90 leading-tight">
              {t('workout.strength.deloadActiveHint')}
            </span>
          )}
        </div>
      </div>

      {/* Editable session name & date */}
      {draft.editingWorkoutId != null && (
        <div className="rounded-xl bg-sky-500/10 border border-sky-500/30 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-sky-200">
          <span>
            {t('workout.strength.editingBanner')}
            {draft.alreadySyncedToHevy ? ` · ${t('workout.strength.editingHevyNotice')}` : ''}
          </span>
          <label className="inline-flex items-center gap-1.5 text-zinc-300">
            <span>{t('workout.strength.durationMinLabel')}</span>
            <input
              type="text"
              inputMode="numeric"
              value={draft.manualDurationInput ?? ''}
              onChange={(e) => onChangeDraft({ ...draft, manualDurationInput: e.target.value })}
              placeholder="60"
              className="w-16 h-7 rounded-lg bg-zinc-950 border border-zinc-700 px-2 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-sky-400"
            />
          </label>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-[1fr_148px] gap-2 pt-0.5">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => onChangeDraft({ ...draft, name: e.target.value })}
          placeholder={t('workout.strength.namePlaceholder')}
          aria-label={t('workout.strength.nameAria')}
          className="h-10 w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 text-base sm:text-sm font-semibold text-zinc-100 focus:outline-none focus:border-emerald-500/60"
        />
        <DateInput
          value={draft.dateIso}
          allowClear={false}
          required
          ariaLabel={t('workout.strength.dateAria')}
          wrapperClassName="w-full"
          className="h-10 w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 text-base sm:text-xs text-zinc-300 tabular-nums focus:outline-none focus:border-emerald-500/60"
          onValidityChange={setIsDateValid}
          onChange={(iso) => {
            if (iso) onChangeDraft({ ...draft, dateIso: iso });
          }}
        />
      </div>

      <LiveTacticalBriefingCard briefing={draft.tacticalBriefing} />

      {/* Empty catalog helper inside active workout */}
      {exercises.length === 0 && (
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-4 flex flex-wrap items-center justify-between gap-3">
          <p className="text-xs text-zinc-400">
            {t('workout.strength.emptyCatalog')}
          </p>
          <button
            type="button"
            onClick={onOpenExerciseLibrary}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-medium cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" />
            <span>{t('workout.strength.pickFromLibrary')}</span>
          </button>
        </div>
      )}

      {/* Exercise blocks */}
      <div className="space-y-3">
        {draft.blocks.map((block, bIdx) => (
          <StrengthExerciseBlockCard
            key={block.uid ?? `${block.exerciseId}-${bIdx}`}
            block={block}
            bIdx={bIdx}
            totalBlocks={draft.blocks.length}
            exercise={exerciseMap.get(block.exerciseId)}
            cadenceEnabled={cadenceEnabled}
            cycleSecondsByUid={cadence.cycleSecondsByUid}
            onMoveBlock={handleMoveBlock}
            onRequestSubstituteBlock={setSubstitutingBlockIdx}
            canSuggestWarmup={canSuggestWarmupSets({
              blocks: draft.blocks,
              blockIndex: bIdx,
              exerciseMap,
            })}
            onInsertWarmupSets={handleInsertWarmupSets}
            onRequestDeleteBlock={setPendingDeleteBlockIdx}
            onDeleteBlockDirect={handleDeleteBlockDirect}
            onSelectBlockEquipment={handleSelectBlockEquipment}
            onUpdateBlock={handleUpdateBlock}
          />
        ))}
      </div>

      {/* Add exercise to active workout + Notes + Finish */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={() => {
              setShowAddExerciseModal(true);
            }}
            className="flex-1 min-w-0 h-11 px-3 rounded-xl bg-zinc-950 hover:bg-zinc-900 border border-zinc-800 hover:border-emerald-500/40 text-xs font-medium text-zinc-200 flex items-center gap-2 touch-manipulation cursor-pointer"
          >
            <Search className="w-4 h-4 text-emerald-400 shrink-0" />
            <span className="truncate">{t('workout.strength.addExerciseBtn')}</span>
          </button>
          <button
            type="button"
            onClick={onRequestCreateExercise}
            className="h-11 px-3 rounded-xl bg-zinc-950 border border-zinc-800 hover:border-zinc-700 text-xs text-zinc-300 shrink-0 whitespace-nowrap touch-manipulation cursor-pointer"
          >
            {t('workout.strength.createExerciseBtn')}
          </button>
        </div>

        <input
          type="text"
          value={draft.notes}
          onChange={(e) => onChangeDraft({ ...draft, notes: e.target.value })}
          placeholder={t('workout.strength.notesPlaceholder')}
          aria-label={t('workout.strength.notesPlaceholder')}
          className="h-11 min-w-0 w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 text-base sm:text-xs text-zinc-200 focus:outline-none focus:border-emerald-500/60"
        />
      </div>

      {/* Sensación global opcional (4 chips rápidos en 1 toque) */}
      <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2.5">
        <WorkoutPerceivedDifficultyChips
          value={draft.perceivedDifficulty ?? null}
          onChange={(next) => onChangeDraft({ ...draft, perceivedDifficulty: next })}
        />
      </div>

      {/* Switch atómico para guardar/descartar tiempos individuales por serie */}
      <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2.5 space-y-1.5">
        <label className="flex items-center justify-between gap-3 cursor-pointer">
          <div className="min-w-0">
            <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
              <Timer className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>{t('workout.strength.saveTimestampsTitle')}</span>
            </span>
            <span className="block text-[11px] text-zinc-500">
              {t('workout.strength.saveTimestampsHint')}
            </span>
          </div>
          <input
            type="checkbox"
            checked={draft.recordItemTimestamps !== false}
            onChange={(e) =>
              onChangeDraft({ ...draft, recordItemTimestamps: e.target.checked })
            }
            className="rounded border-zinc-700 bg-zinc-950 accent-emerald-500 h-4 w-4 shrink-0"
          />
        </label>
        {cadence.likelyBatchLogged && draft.recordItemTimestamps !== false && (
          <p className="text-[11px] text-amber-300">
            {t('workout.strength.batchLoggedWarn')}
          </p>
        )}
      </div>

      <AddStrengthExerciseModal
        open={showAddExerciseModal}
        exercises={exercises}
        onClose={() => setShowAddExerciseModal(false)}
        onAddExercise={onAddExercise}
      />

      <SubstituteExerciseModal
        open={substitutingBlockIdx !== null}
        sourceExercise={
          substitutingBlockIdx !== null
            ? (exerciseMap.get(draft.blocks[substitutingBlockIdx]?.exerciseId ?? -1) ?? null)
            : null
        }
        currentBlock={
          substitutingBlockIdx !== null ? (draft.blocks[substitutingBlockIdx] ?? null) : null
        }
        exercises={exercises}
        exerciseIdsInDraft={exerciseIdsInDraft}
        activeDiscomforts={activeDiscomforts}
        onClose={() => setSubstitutingBlockIdx(null)}
        onSelectExercise={handleSubstituteSelect}
      />

      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t border-zinc-800">
        <button
          type="button"
          onClick={() => {
            if (window.confirm(t('workout.strength.confirmDiscard'))) {
              onChangeDraft(null);
            }
          }}
          className="h-10 px-3 rounded-xl text-xs text-zinc-400 hover:text-rose-300 hover:bg-zinc-950 touch-manipulation cursor-pointer"
        >
          {t('workout.discardDraft')}
        </button>

        <button
          type="button"
          disabled={isSaving || !isDateValid || draft.blocks.length === 0}
          onClick={handleRequestSave}
          className="w-full sm:w-auto h-11 inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-emerald-500 hover:bg-emerald-400 active:bg-emerald-300 disabled:opacity-40 text-zinc-950 font-semibold text-sm sm:text-xs touch-manipulation select-none cursor-pointer"
        >
          <Check className="w-4 h-4" />
          <span>{isSaving ? t('workout.saving') : t('workout.strength.finishBtn')}</span>
        </button>
      </div>

      <StrengthWorkoutConfirmModals
        pendingDeleteBlockIdx={pendingDeleteBlockIdx}
        pendingUncheckedSave={pendingUncheckedSave}
        onCancelDeleteBlock={() => setPendingDeleteBlockIdx(null)}
        onConfirmDeleteBlock={() => {
          if (pendingDeleteBlockIdx !== null) {
            const next = draft.blocks.filter((_, i) => i !== pendingDeleteBlockIdx);
            onChangeDraft({ ...draft, blocks: next });
          }
          setPendingDeleteBlockIdx(null);
        }}
        onCancelUncheckedSave={() => setPendingUncheckedSave(0)}
        onConfirmSaveWithDirty={handleConfirmSaveWithDirty}
      />
    </section>
  );
}
