import { memo, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Edit3,
  MessageSquare,
  Plus,
  Timer,
  Trash2,
  TrendingUp,
  X,
} from 'lucide-react';
import { apiFetch } from '../../../lib/api.js';
import type {
  ExerciseEquipment,
  ExerciseLoadMode,
  FitnessExerciseDTO,
} from '../../../../shared/types.js';
import {
  buildInitialSetsForExercise,
  buildNewSetForBlock,
  type DraftExerciseBlock,
  type DraftSetRow,
  findTopWorkingWeight,
  formatCycleDuration,
  formatKg,
  formatReps,
  formatSetPerformance,
  getCopyableWeightForSet,
  hasHalfRep,
  isLikelyWarmupSet,
  parseDecimal,
  parseReps,
  resolveNumericWeightInput,
  shouldApplySuggestedTargetToPrevSet,
  shouldDisplayBlockSuggestedTarget,
  stepRepsInput,
  stepWeightInput,
  toggleHalfRepInput,
} from '../../../lib/active-workout.js';
import {
  EQUIPMENT_LABELS,
  formatSuggestedTargetSummary,
  makeUid,
  SET_TYPE_META,
  SET_TYPE_ORDER,
  SUGGESTED_ACTION_META,
} from '../../../lib/fitness-constants.js';
import { formatDateIso } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import { TermTooltip } from '../../TermTooltip.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { MuscleBadge } from '../MuscleBadge.js';

/** Actualiza el equipamiento de un bloque y precarga series previas o sugerencias compatibles sin perder series completadas. */
export function applyBlockEquipmentSelection(params: {
  blocks: ReadonlyArray<DraftExerciseBlock>;
  blockIndex: number;
  nextVal: string;
  exercise: FitnessExerciseDTO | undefined;
  loadMode: ExerciseLoadMode;
  defaultLoadLabel: string | null;
  makeUid: () => string;
}): DraftExerciseBlock[] {
  const { blocks, blockIndex, nextVal, exercise: ex, loadMode, defaultLoadLabel, makeUid: uidFn } = params;
  const nextEquip = nextVal ? (nextVal as ExerciseEquipment) : null;
  const equipStats = nextEquip
    ? ex?.byEquipment.find((b) => b.equipment === nextEquip) ?? null
    : null;
  const equipPrevSets = equipStats?.previousSession?.sets ?? [];

  return blocks.map((b, bi) => {
    if (bi !== blockIndex) return b;
    const matchingSuggestedTarget =
      nextEquip &&
      b.suggestedTarget &&
      (!b.suggestedTarget.lastEquipment || b.suggestedTarget.lastEquipment === nextEquip)
        ? b.suggestedTarget
        : null;

    if (equipPrevSets.length > 0 || matchingSuggestedTarget) {
      if (!b.sets.some((row) => row.isCompleted)) {
        return {
          ...b,
          equipment: nextEquip,
          sets: buildInitialSetsForExercise({
            prevSets: equipPrevSets,
            fallbackCount: b.sets.length || 3,
            fallbackReps: b.defaultReps ?? 8,
            loadMode,
            defaultLoadLabel,
            suggestedTarget: matchingSuggestedTarget,
            makeUid: uidFn,
          }),
        };
      }
      const topWorkingWeight = matchingSuggestedTarget
        ? findTopWorkingWeight(equipPrevSets, loadMode)
        : null;
      return {
        ...b,
        equipment: nextEquip,
        sets: b.sets.map((row, ri) => {
          if (row.isCompleted || row.weightInput.trim() !== '') return row;
          const prev = equipPrevSets[ri];
          const setType = prev?.setType ?? row.setType;
          const applySuggested =
            Boolean(matchingSuggestedTarget) &&
            (prev
              ? shouldApplySuggestedTargetToPrevSet(prev, topWorkingWeight, loadMode)
              : setType === 'normal' || setType === 'failure');

          if (applySuggested && matchingSuggestedTarget) {
            const suggestedWeightInput = resolveNumericWeightInput(
              matchingSuggestedTarget.recommendedWeightKg,
              loadMode
            );
            const weightInput =
              suggestedWeightInput || resolveNumericWeightInput(prev?.weightKg, loadMode);
            const repsInput =
              matchingSuggestedTarget.recommendedReps != null &&
              matchingSuggestedTarget.recommendedReps > 0
                ? formatReps(matchingSuggestedTarget.recommendedReps)
                : prev && prev.reps > 0
                  ? formatReps(prev.reps)
                  : row.repsInput;
            const rirInput =
              matchingSuggestedTarget.recommendedRir != null
                ? String(matchingSuggestedTarget.recommendedRir)
                : prev?.rir != null
                  ? String(prev.rir)
                  : row.rirInput;
            return {
              ...row,
              setType,
              weightInput,
              loadLabel:
                loadMode === 'options'
                  ? (prev?.loadLabel ?? row.loadLabel ?? defaultLoadLabel)
                  : null,
              repsInput,
              rirInput,
            };
          }

          if (!prev) return row;
          return {
            ...row,
            setType: prev.setType,
            weightInput: resolveNumericWeightInput(prev.weightKg, loadMode),
            loadLabel:
              loadMode === 'options'
                ? (prev.loadLabel ?? row.loadLabel ?? defaultLoadLabel)
                : null,
            repsInput: prev.reps > 0 ? formatReps(prev.reps) : '',
            rirInput: prev.rir != null ? String(prev.rir) : row.rirInput,
          };
        }),
      };
    }
    return {
      ...b,
      equipment: nextEquip,
    };
  });
}

export interface StrengthExerciseBlockCardProps {
  block: DraftExerciseBlock;
  bIdx: number;
  totalBlocks: number;
  exercise: FitnessExerciseDTO | undefined;
  cadenceEnabled: boolean;
  cycleSecondsByUid: Record<string, number | null>;
  onMoveBlock: (fromIdx: number, delta: -1 | 1) => void;
  onRequestDeleteBlock: (blockIdx: number) => void;
  onDeleteBlockDirect: (blockIdx: number) => void;
  onSelectBlockEquipment: (
    blockIdx: number,
    nextVal: string,
    exercise: FitnessExerciseDTO | undefined,
    loadMode: ExerciseLoadMode,
    defaultLoadLabel: string | null
  ) => void;
  onUpdateBlock: (blockIdx: number, updater: (block: DraftExerciseBlock) => DraftExerciseBlock) => void;
}

export const StrengthExerciseBlockCard = memo(function StrengthExerciseBlockCard({
  block,
  bIdx,
  totalBlocks,
  exercise: ex,
  cadenceEnabled,
  cycleSecondsByUid,
  onMoveBlock,
  onRequestDeleteBlock,
  onDeleteBlockDirect,
  onSelectBlockEquipment,
  onUpdateBlock,
}: StrengthExerciseBlockCardProps) {
  const { t, locale } = useI18n();
  const qc = useQueryClient();
  const [editingExNote, setEditingExNote] = useState(false);
  const [exNoteDraft, setExNoteDraft] = useState('');
  const [showBlockNote, setShowBlockNote] = useState(Boolean(block.blockNote?.trim()));
  const saveExerciseNoteMut = useMutation({
    mutationFn: ({ exerciseId, notes }: { exerciseId: number; notes: string | null }) =>
      apiFetch<FitnessExerciseDTO>(`/api/fitness/exercises/${exerciseId}`, {
        method: 'PATCH',
        body: JSON.stringify({ notes }),
      }),
    onSuccess: () => {
      setEditingExNote(false);
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    },
  });
                    const loadMode = ex?.loadMode ?? 'weight';
          const loadUnit = ex?.loadUnit ?? null;
          const loadOptions = ex?.loadOptions ?? [];
          const defaultLoadLabel = loadMode === 'options' ? (loadOptions[0] ?? null) : null;
          const activeEquip = block.equipment ?? ex?.equipment ?? null;
          const activeEquipStats = activeEquip
            ? ex?.byEquipment.find((b) => b.equipment === activeEquip) ?? null
            : null;
          const prevSession =
            activeEquipStats?.previousSession ??
            (ex?.equipment || (ex?.byEquipment.length ?? 0) === 0
              ? (ex?.previousSession ?? null)
              : null);
          const best1RmKg =
            loadMode === 'weight'
              ? (activeEquipStats?.best1RmKg ?? (ex?.equipment ? ex.best1RmKg : null))
              : null;

          const handleSelectBlockEquipment = (nextVal: string) => {
            onSelectBlockEquipment(bIdx, nextVal, ex, loadMode, defaultLoadLabel);
          };

          const showSuggestedTarget = shouldDisplayBlockSuggestedTarget(block);
          const suggestedMeta =
            showSuggestedTarget && block.suggestedTarget
              ? SUGGESTED_ACTION_META[block.suggestedTarget.progressionAction]
              : null;

          return (
            <div
              key={`${block.exerciseId}-${bIdx}`}
              className="rounded-2xl bg-zinc-950/90 border border-zinc-800/90 p-3 sm:p-4 space-y-2.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <h3 className="text-sm sm:text-base font-semibold text-zinc-100 leading-snug">
                      {ex?.name ?? t('workout.strength.exerciseFallback', { id: block.exerciseId })}
                    </h3>
                    {ex?.name && <ExerciseSearchButton exerciseName={ex.name} />}
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {ex && (
                      <MuscleBadge
                        muscleGroup={ex.muscleGroup}
                        subgroups={ex.primarySubgroups}
                        showSubgroups={ex.primarySubgroups.length > 0}
                        suffix={ex.equipment ? `· ${EQUIPMENT_LABELS[ex.equipment]}` : null}
                      />
                    )}
                    {block.targetHint && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-300 border border-emerald-500/20 tabular-nums">
                        {t('workout.strength.targetPrefix')} {block.targetHint}
                      </span>
                    )}
                    {showSuggestedTarget && block.suggestedTarget && suggestedMeta && (
                      <span
                        className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border tabular-nums ${suggestedMeta.cls}`}
                      >
                        <TrendingUp className="w-3 h-3 shrink-0" />
                        <span>
                          {formatSuggestedTargetSummary({
                            target: block.suggestedTarget,
                            loadMode,
                            loadUnit,
                          })}{' '}
                          ({suggestedMeta.label})
                        </span>
                      </span>
                    )}
                    {best1RmKg != null && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/20 tabular-nums">
                        <TermTooltip termId="e1rm">1RM</TermTooltip>: {formatKg(best1RmKg)} kg
                      </span>
                    )}
                  </div>

                  {ex && ex.equipment === null && (
                    <select
                      value={block.equipment ?? ''}
                      onChange={(e) => handleSelectBlockEquipment(e.target.value)}
                      aria-label={t('workout.strength.equipmentAria', { name: ex.name })}
                      className={`w-full sm:w-auto h-9 rounded-lg border px-2.5 text-base sm:text-xs font-medium cursor-pointer focus:outline-none ${
                        block.equipment
                          ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                          : 'bg-amber-500/10 border-amber-500/50 text-amber-200'
                      }`}
                    >
                      <option value="">{t('workout.strength.pickEquipment')}</option>
                      {(Object.keys(EQUIPMENT_LABELS) as ExerciseEquipment[]).map(
                        (eqKey) => (
                          <option key={eqKey} value={eqKey}>
                            {EQUIPMENT_LABELS[eqKey]}
                          </option>
                        )
                      )}
                    </select>
                  )}

                  {showSuggestedTarget && block.suggestedTarget?.rationale && (
                    <p className="text-[11px] text-zinc-400 leading-relaxed">
                      {block.suggestedTarget.rationale}
                    </p>
                  )}

                  {/* Notas del ejercicio (persistente, editable inline), de rutina y de la sesión previa */}
                  {ex && (
                    <div className="space-y-1">
                      {editingExNote ? (
                        <div className="flex items-center gap-1.5 pt-0.5">
                          <input
                            type="text"
                            value={exNoteDraft}
                            onChange={(e) => setExNoteDraft(e.target.value)}
                            placeholder={t('workout.strength.exerciseNotePlaceholder')}
                            maxLength={500}
                            className="flex-1 min-w-0 h-8 rounded-lg bg-zinc-900 border border-emerald-500/40 px-2.5 text-xs text-zinc-100 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={saveExerciseNoteMut.isPending}
                            onClick={() =>
                              saveExerciseNoteMut.mutate({
                                exerciseId: ex.id,
                                notes: exNoteDraft.trim() || null,
                              })
                            }
                            className="h-8 px-2.5 rounded-lg bg-emerald-500 text-zinc-950 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                          >
                            {t('workout.save')}
                          </button>
                          <button
                            type="button"
                            onClick={() => setEditingExNote(false)}
                            aria-label={t('workout.cancel')}
                            className="h-8 w-8 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : ex.notes ? (
                        <div className="flex items-start gap-1.5 text-[11px] text-zinc-300/90 leading-relaxed">
                          <span className="flex-1 min-w-0">
                            <span className="text-zinc-500">{t('workout.strength.exerciseNoteLabel')}</span>{' '}
                            {ex.notes}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setExNoteDraft(ex.notes ?? '');
                              setEditingExNote(true);
                            }}
                            title={t('workout.strength.editExerciseNoteTitle')}
                            aria-label={t('workout.strength.editExerciseNoteTitle')}
                            className="p-1 rounded text-zinc-500 hover:text-emerald-300 shrink-0 cursor-pointer"
                          >
                            <Edit3 className="w-3 h-3" />
                          </button>
                        </div>
                      ) : null}

                      {block.routineItemNotes && (
                        <p className="text-[11px] text-emerald-300/80 leading-relaxed">
                          <span className="text-emerald-500/80">{t('workout.strength.routineNoteLabel')}</span>{' '}
                          {block.routineItemNotes}
                        </p>
                      )}

                      {prevSession?.lastBlockNote && (
                        <p className="text-[11px] text-sky-300/85 italic leading-relaxed">
                          {t('workout.strength.prevBlockNote', { note: prevSession.lastBlockNote })}
                        </p>
                      )}

                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        {!ex.notes && !editingExNote && (
                          <button
                            type="button"
                            onClick={() => {
                              setExNoteDraft('');
                              setEditingExNote(true);
                            }}
                            className="inline-flex items-center gap-1 text-[10px] text-zinc-500 hover:text-emerald-300 cursor-pointer"
                          >
                            <Edit3 className="w-2.5 h-2.5" />
                            <span>{t('workout.strength.addExerciseNoteBtn')}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setShowBlockNote((v) => !v)}
                          className="inline-flex items-center gap-1 text-[10px] text-zinc-500 hover:text-sky-300 cursor-pointer"
                        >
                          <MessageSquare className="w-2.5 h-2.5" />
                          <span>
                            {showBlockNote || block.blockNote?.trim()
                              ? t('workout.strength.blockNoteToggleHide')
                              : t('workout.strength.blockNoteToggleAdd')}
                          </span>
                        </button>
                      </div>

                      {showBlockNote && (
                        <input
                          type="text"
                          value={block.blockNote ?? ''}
                          onChange={(e) =>
                            onUpdateBlock(bIdx, (cur) => ({ ...cur, blockNote: e.target.value }))
                          }
                          placeholder={t('workout.strength.blockNotePlaceholder')}
                          maxLength={400}
                          className="w-full h-8 rounded-lg bg-zinc-900/90 border border-sky-500/30 px-2.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-sky-400/60"
                        />
                      )}
                    </div>
                  )}

                  {prevSession ? (
                    <p className="text-[11px] text-zinc-500 leading-relaxed">
                      {t('workout.strength.lastTime', { date: formatDateIso(prevSession.dateIso) })}
                      {prevSession.sets
                        .map((ps) =>
                          formatSetPerformance({
                            loadMode,
                            loadUnit,
                            weightKg: ps.weightKg,
                            loadLabel: ps.loadLabel,
                            reps: ps.reps,
                          })
                        )
                        .join(' · ')}
                    </p>
                  ) : (
                    ex &&
                    ex.equipment === null &&
                    !block.equipment && (
                      <p className="text-[11px] text-amber-400/80">
                        {t('workout.strength.selectEquipmentHint')}
                      </p>
                    )
                  )}
                </div>

                <div className="flex items-center gap-1 shrink-0">
                  {totalBlocks > 1 && (
                    <>
                      <button
                        type="button"
                        disabled={bIdx === 0}
                        onClick={() => onMoveBlock(bIdx, -1)}
                        aria-label={t('workout.strength.moveUpAria', { name: ex?.name ?? 'ejercicio' })}
                        title={t('workout.strength.moveUpTitle')}
                        className="h-8 w-8 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 disabled:opacity-25 touch-manipulation cursor-pointer"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={bIdx === totalBlocks - 1}
                        onClick={() => onMoveBlock(bIdx, 1)}
                        aria-label={t('workout.strength.moveDownAria', { name: ex?.name ?? 'ejercicio' })}
                        title={t('workout.strength.moveDownTitle')}
                        className="h-8 w-8 flex items-center justify-center rounded-lg text-zinc-500 hover:text-zinc-200 hover:bg-zinc-900 disabled:opacity-25 touch-manipulation cursor-pointer"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      const hasBlockData = block.sets.some(
                        (row) => row.isCompleted || row.dirtyByUser
                      );
                      if (hasBlockData) {
                        onRequestDeleteBlock(bIdx);
                        return;
                      }
                      onDeleteBlockDirect(bIdx);
                    }}
                    className="h-8 w-8 shrink-0 flex items-center justify-center rounded-lg text-zinc-500 hover:text-rose-400 hover:bg-zinc-900 active:bg-zinc-800 touch-manipulation cursor-pointer"
                    title={t('workout.strength.removeBlockTitle')}
                    aria-label={t('workout.strength.removeBlockAria', { name: ex?.name ?? 'ejercicio' })}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {/* Vertical mobile-optimized set cards */}
              <div className="space-y-2">
                {block.sets.map((s, sIdx) => {
                  const prevSet = prevSession?.sets[sIdx] ?? null;
                  const typeMeta = SET_TYPE_META[s.setType];
                  const copyableWeight =
                    loadMode === 'weight' ||
                    loadMode === 'assisted' ||
                    loadMode === 'custom_number'
                      ? getCopyableWeightForSet(block.sets, sIdx, prevSet)
                      : null;

                  const updateRow = (patch: Partial<DraftSetRow>, markDirty = false) => {
                    const nextPatch = markDirty ? { ...patch, dirtyByUser: true } : patch;
                    onUpdateBlock(bIdx, (b) => ({
                      ...b,
                      sets: b.sets.map((row, ri) =>
                        ri === sIdx ? { ...row, ...nextPatch } : row
                      ),
                    }));
                  };

                  const cycleSetType = () => {
                    const nextIdx =
                      (SET_TYPE_ORDER.indexOf(s.setType) + 1) % SET_TYPE_ORDER.length;
                    updateRow({ setType: SET_TYPE_ORDER[nextIdx]! });
                  };

                  return (
                    <div
                      key={s.uid}
                      className={`rounded-xl p-2.5 space-y-2 border transition-colors ${
                        s.isCompleted
                          ? 'bg-emerald-500/10 border-emerald-500/30'
                          : 'bg-zinc-900/70 border-zinc-800/80'
                      }`}
                    >
                      {/* Subrow A: Set badge, previous mark quick-fill, RIR & delete */}
                      <div className="flex items-center justify-between gap-1.5">
                        <div className="flex items-center gap-1.5 min-w-0 flex-wrap">
                          <button
                            type="button"
                            onClick={cycleSetType}
                            title={t('workout.strength.setTypeTitle', { label: typeMeta.label })}
                            className={`h-7 min-w-[34px] px-2 rounded-lg border text-xs font-semibold tabular-nums touch-manipulation select-none cursor-pointer ${typeMeta.badgeClass}`}
                          >
                            {s.setType === 'normal'
                              ? `S${sIdx + 1}`
                              : `${sIdx + 1}·${typeMeta.short}`}
                          </button>

                          {isLikelyWarmupSet(block.sets, sIdx, loadMode) && (
                            <button
                              type="button"
                              onClick={() => updateRow({ setType: 'warmup' })}
                              title={t('workout.strength.warmupHintTitle')}
                              className="h-7 px-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[11px] font-semibold text-amber-200 touch-manipulation select-none cursor-pointer"
                            >
                              {t('workout.strength.warmupAsk')}
                            </button>
                          )}

                          {prevSet && (
                            <span className="h-7 px-2 inline-flex items-center rounded-lg bg-zinc-950/80 border border-zinc-800/80 text-[11px] text-zinc-400 truncate tabular-nums select-none">
                              {t('workout.strength.prevPrefix')}{' '}
                              {formatSetPerformance({
                                loadMode,
                                loadUnit,
                                weightKg: prevSet.weightKg,
                                loadLabel: prevSet.loadLabel,
                                reps: prevSet.reps,
                              })}
                            </span>
                          )}

                          {cadenceEnabled &&
                            s.isCompleted &&
                            cycleSecondsByUid[s.uid] != null && (
                              <span
                                title={t('workout.strength.cycleTitle')}
                                className="h-7 px-2 inline-flex items-center gap-1 rounded-lg bg-sky-500/10 border border-sky-500/25 text-[10px] font-mono text-sky-200 tabular-nums select-none"
                              >
                                <Timer className="w-3 h-3 shrink-0" />
                                {t('workout.strength.cycleLabel', { dur: formatCycleDuration(cycleSecondsByUid[s.uid]!) })}
                              </span>
                            )}
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <div className="inline-flex items-center gap-1 text-[10px] text-zinc-500">
                            <TermTooltip termId="rir">RIR</TermTooltip>
                            <input
                              type="text"
                              inputMode="decimal"
                              value={s.rirInput}
                              onChange={(e) => updateRow({ rirInput: e.target.value }, true)}
                              placeholder="—"
                              aria-label={t('workout.strength.rirAria', { n: sIdx + 1 })}
                              className="h-7 w-11 rounded-lg bg-zinc-950 border border-zinc-800 px-1 text-center text-base sm:text-xs text-zinc-200 tabular-nums focus:outline-none focus:border-emerald-500/60"
                            />
                          </div>

                          <button
                            type="button"
                            onClick={() => {
                              const hasData =
                                s.isCompleted ||
                                s.weightInput.trim() !== '' ||
                                s.repsInput.trim() !== '';
                              if (
                                hasData &&
                                !window.confirm(t('workout.strength.confirmDeleteSet', { n: sIdx + 1 }))
                              ) {
                                return;
                              }
                              onUpdateBlock(bIdx, (b) => ({
                                ...b,
                                sets: b.sets.filter((_, ri) => ri !== sIdx),
                              }));
                            }}
                            aria-label={t('workout.strength.deleteSetAria', { n: sIdx + 1 })}
                            className="h-10 w-10 rounded-lg flex items-center justify-center text-zinc-500 hover:text-rose-400 active:bg-zinc-800 touch-manipulation cursor-pointer"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                      </div>

                      {/* Quick-copy load button when the set currently has no value */}
                      {copyableWeight && (
                        <button
                          type="button"
                          onClick={() =>
                            updateRow({ weightInput: formatKg(copyableWeight.weightKg) }, true)
                          }
                          className="w-full h-9 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 active:bg-amber-500/30 border border-amber-500/35 text-amber-200 text-xs font-semibold flex items-center justify-center gap-1.5 tabular-nums touch-manipulation select-none cursor-pointer"
                        >
                          <Copy className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {loadMode === 'custom_number'
                              ? t('workout.strength.copyCustom', { val: `${formatKg(copyableWeight.weightKg)}${loadUnit ? ` ${loadUnit}` : ''}` })
                              : loadMode === 'assisted'
                                ? t('workout.strength.copyAssisted', { val: formatKg(copyableWeight.weightKg) })
                                : t('workout.strength.copyWeight', { val: formatKg(copyableWeight.weightKg) })}
                          </span>
                        </button>
                      )}

                      {/* Subrow B: Load control adapted to exercise loadMode */}
                      {(loadMode === 'weight' || loadMode === 'assisted') && (
                        <div className="space-y-1">
                          {loadMode === 'assisted' && (
                            <span className="block text-[10px] text-sky-300/80 px-0.5">
                              {t('workout.strength.assistedHint')}
                            </span>
                          )}
                          <div className="grid grid-cols-[44px_48px_minmax(0,1fr)_48px_44px] gap-1 items-center">
                            <button
                              type="button"
                              onClick={() =>
                                updateRow({ weightInput: stepWeightInput(s.weightInput, -10) }, true)
                              }
                              aria-label={`Restar 10 kg serie ${sIdx + 1}`}
                              className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
                            >
                              -10
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateRow(
                                  { weightInput: stepWeightInput(s.weightInput, -2.5) },
                                  true
                                )
                              }
                              aria-label={`Restar 2,5 kg serie ${sIdx + 1}`}
                              className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
                            >
                              -2,5
                            </button>
                            <div className="relative">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={s.weightInput}
                                onChange={(e) => updateRow({ weightInput: e.target.value }, true)}
                                placeholder={prevSet ? formatKg(prevSet.weightKg) : '0'}
                                aria-label={
                                  loadMode === 'assisted'
                                    ? t('workout.strength.assistAria', { n: sIdx + 1 })
                                    : t('workout.strength.weightAria', { n: sIdx + 1 })
                                }
                                className="h-10 w-full rounded-lg bg-zinc-950 border border-zinc-700/80 pl-2 pr-7 text-center text-base font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-500/60"
                              />
                              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-zinc-500">
                                kg
                              </span>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                updateRow(
                                  { weightInput: stepWeightInput(s.weightInput, 2.5) },
                                  true
                                )
                              }
                              aria-label={`Sumar 2,5 kg serie ${sIdx + 1}`}
                              className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
                            >
                              +2,5
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                updateRow({ weightInput: stepWeightInput(s.weightInput, 10) }, true)
                              }
                              aria-label={`Sumar 10 kg serie ${sIdx + 1}`}
                              className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
                            >
                              +10
                            </button>
                          </div>
                        </div>
                      )}

                      {loadMode === 'options' && loadOptions.length > 0 && (
                        <div className="space-y-1">
                          {loadUnit && (
                            <span className="block text-[10px] uppercase tracking-wider text-zinc-500 px-0.5">
                              {loadUnit}
                            </span>
                          )}
                          <div
                            className={
                              loadOptions.length === 2
                                ? 'grid grid-cols-2 gap-1.5'
                                : 'flex flex-wrap gap-1.5'
                            }
                          >
                            {loadOptions.map((opt) => {
                              const activeLabel = s.loadLabel ?? defaultLoadLabel;
                              const isSelected = activeLabel === opt;
                              return (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => updateRow({ loadLabel: opt }, true)}
                                  aria-pressed={isSelected}
                                  className={`h-10 px-3 rounded-lg border text-xs font-semibold transition-colors touch-manipulation select-none cursor-pointer ${
                                    loadOptions.length > 2 ? 'flex-1 min-w-[96px]' : ''
                                  } ${
                                    isSelected
                                      ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200'
                                      : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 active:bg-zinc-800'
                                  }`}
                                >
                                  {opt}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      )}

                      {loadMode === 'custom_number' && (
                        <div className="grid grid-cols-[52px_minmax(0,1fr)_52px] gap-1.5 items-center">
                          <button
                            type="button"
                            onClick={() =>
                              updateRow({ weightInput: stepWeightInput(s.weightInput, -1) }, true)
                            }
                            aria-label={`Restar 1 ${loadUnit ?? 'unidad'} serie ${sIdx + 1}`}
                            className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
                          >
                            -1
                          </button>
                          <div className="relative">
                            <input
                              type="text"
                              inputMode="decimal"
                              value={s.weightInput}
                              onChange={(e) => updateRow({ weightInput: e.target.value }, true)}
                              placeholder={prevSet ? formatKg(prevSet.weightKg) : '0'}
                              aria-label={`${loadUnit ?? 'Valor'} serie ${sIdx + 1}`}
                              className={`h-10 w-full rounded-lg bg-zinc-950 border border-zinc-700/80 pl-2 text-center text-base font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-500/60 ${
                                loadUnit ? 'pr-14' : 'pr-2'
                              }`}
                            />
                            {loadUnit && (
                              <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-zinc-500 truncate max-w-[48px]">
                                {loadUnit}
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() =>
                              updateRow({ weightInput: stepWeightInput(s.weightInput, 1) }, true)
                            }
                            aria-label={`Sumar 1 ${loadUnit ?? 'unidad'} serie ${sIdx + 1}`}
                            className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
                          >
                            +1
                          </button>
                        </div>
                      )}

                      {/* Subrow C: Reps with -1 / input / +1 / +½ + Complete button */}
                      <div className="grid grid-cols-[38px_minmax(0,1fr)_38px_42px_68px] sm:grid-cols-[48px_minmax(0,1fr)_48px_52px_96px] gap-1 sm:gap-1.5 items-center">
                        <button
                          type="button"
                          onClick={() =>
                            updateRow({ repsInput: stepRepsInput(s.repsInput, -1) }, true)
                          }
                          aria-label={`Restar 1 repetición serie ${sIdx + 1}`}
                          className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
                        >
                          -1
                        </button>
                        <div className="relative">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={s.repsInput}
                            onChange={(e) => updateRow({ repsInput: e.target.value }, true)}
                            placeholder={
                              prevSet
                                ? formatReps(prevSet.reps)
                                : String(block.defaultReps ?? 8)
                            }
                            aria-label={`Repeticiones serie ${sIdx + 1}`}
                            className="h-10 w-full rounded-lg bg-zinc-950 border border-zinc-700/80 pl-2 pr-8 sm:pr-10 text-center text-base font-semibold text-zinc-100 tabular-nums focus:outline-none focus:border-emerald-500/60"
                          />
                          <span className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-zinc-500">
                            reps
                          </span>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            updateRow({ repsInput: stepRepsInput(s.repsInput, 1) }, true)
                          }
                          aria-label={`Sumar 1 repetición serie ${sIdx + 1}`}
                          className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
                        >
                          +1
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            updateRow({ repsInput: toggleHalfRepInput(s.repsInput) }, true)
                          }
                          aria-pressed={hasHalfRep(s.repsInput)}
                          aria-label={t('workout.strength.halfRepAria', { n: sIdx + 1 })}
                          title={t('workout.strength.halfRepTitle')}
                          className={`h-10 rounded-lg border text-xs font-semibold tabular-nums transition-colors touch-manipulation select-none cursor-pointer ${
                            hasHalfRep(s.repsInput)
                              ? 'bg-amber-500/20 border-amber-500/60 text-amber-200'
                              : 'bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border-zinc-800 text-zinc-400'
                          }`}
                        >
                          +½
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const nextDone = !s.isCompleted;
                            const autoWeight =
                              nextDone && !s.weightInput.trim() && copyableWeight
                                ? formatKg(copyableWeight.weightKg)
                                : s.weightInput;
                            const autoLoadLabel =
                              nextDone && loadMode === 'options' && !s.loadLabel
                                ? defaultLoadLabel
                                : s.loadLabel;
                            const autoReps =
                              nextDone && !s.repsInput.trim()
                                ? prevSet
                                  ? formatReps(prevSet.reps)
                                  : String(block.defaultReps ?? 8)
                                : s.repsInput;
                            updateRow({
                              isCompleted: nextDone,
                              completedAt: nextDone ? Math.floor(Date.now() / 1000) : null,
                              weightInput: autoWeight,
                              loadLabel: autoLoadLabel,
                              repsInput: autoReps,
                            });
                          }}
                          aria-label={t('workout.strength.completeSetAria', { n: sIdx + 1 })}
                          className={`h-10 rounded-lg flex items-center justify-center gap-1 text-xs font-semibold transition-colors touch-manipulation select-none cursor-pointer ${
                            s.isCompleted
                              ? 'bg-emerald-500 text-zinc-950 font-bold shadow-sm shadow-emerald-950/30'
                              : 'bg-zinc-800 hover:bg-zinc-700 active:bg-zinc-700 text-zinc-200 border border-zinc-700'
                          }`}
                        >
                          <Check className="w-4 h-4 shrink-0" />
                          <span>{s.isCompleted ? t('workout.strength.done') : 'OK'}</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => {
                  const newRow = buildNewSetForBlock(
                    makeUid(),
                    loadMode === 'options' ? defaultLoadLabel : null
                  );
                  onUpdateBlock(bIdx, (b) => ({ ...b, sets: [...b.sets, newRow] }));
                }}
                className="w-full h-9 rounded-xl border border-dashed border-zinc-800 hover:border-zinc-700 active:bg-zinc-900 bg-zinc-900/40 text-xs font-medium text-zinc-300 flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t('workout.strength.addSet')}</span>
              </button>
            </div>
          );
});
