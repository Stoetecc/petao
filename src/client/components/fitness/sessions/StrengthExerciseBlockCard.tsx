import { memo, useCallback, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  Edit3,
  Flame,
  MessageSquare,
  Plus,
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
  buildNewSetForBlock,
  type DraftExerciseBlock,
  type DraftSetRow,
  formatKg,
  formatSetPerformance,
  getCopyableWeightForSet,
  isLikelyWarmupSet,
  shouldDisplayBlockSuggestedTarget,
} from '../../../lib/active-workout.js';
import {
  EQUIPMENT_LABELS,
  formatSuggestedTargetSummary,
  getEquipmentLabel,
  getSuggestedActionMeta,
  makeUid,
} from '../../../lib/fitness-constants.js';
import { formatDateIso } from '../../../lib/format.js';
import { useI18n } from '../../../i18n/index.js';
import { TermTooltip } from '../../TermTooltip.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { applyBlockEquipmentSelection } from './strength-block-helpers.js';
import { StrengthSetRowCard } from './StrengthSetRowCard.js';

export { applyBlockEquipmentSelection };

export interface StrengthExerciseBlockCardProps {
  block: DraftExerciseBlock;
  bIdx: number;
  totalBlocks: number;
  exercise: FitnessExerciseDTO | undefined;
  cadenceEnabled: boolean;
  cycleSecondsByUid: Record<string, number | null>;
  onMoveBlock: (fromIdx: number, delta: -1 | 1) => void;
  onRequestSubstituteBlock: (blockIdx: number) => void;
  canSuggestWarmup: boolean;
  onInsertWarmupSets: (blockIdx: number) => void;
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
  onRequestSubstituteBlock,
  canSuggestWarmup,
  onInsertWarmupSets,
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

  const handleUpdateRow = useCallback(
    (sIdx: number, patch: Partial<DraftSetRow>, markDirty = false) => {
      const nextPatch = markDirty ? { ...patch, dirtyByUser: true } : patch;
      onUpdateBlock(bIdx, (b) => ({
        ...b,
        sets: b.sets.map((row, ri) => (ri === sIdx ? { ...row, ...nextPatch } : row)),
      }));
    },
    [bIdx, onUpdateBlock]
  );

  const handleDeleteRow = useCallback(
    (sIdx: number, s: DraftSetRow) => {
      const hasData =
        s.isCompleted || s.weightInput.trim() !== '' || s.repsInput.trim() !== '';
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
    },
    [bIdx, onUpdateBlock, t]
  );

  const showSuggestedTarget = shouldDisplayBlockSuggestedTarget(block);
  const suggestedMeta =
    showSuggestedTarget && block.suggestedTarget
      ? getSuggestedActionMeta(block.suggestedTarget.progressionAction, locale)
      : null;
  const fallbackName = locale === 'en' ? 'exercise' : 'ejercicio';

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
                suffix={ex.equipment ? `· ${getEquipmentLabel(ex.equipment, locale)}` : null}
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
                    locale,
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
              className={`w-full sm:w-auto h-10 rounded-lg border px-2.5 text-base sm:text-xs font-medium cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-400 ${
                block.equipment
                  ? 'bg-zinc-900 border-zinc-700 text-zinc-200'
                  : 'bg-amber-500/10 border-amber-500/50 text-amber-200'
              }`}
            >
              <option value="">{t('workout.strength.pickEquipment')}</option>
              {(Object.keys(EQUIPMENT_LABELS) as ExerciseEquipment[]).map((eqKey) => (
                <option key={eqKey} value={eqKey}>
                  {getEquipmentLabel(eqKey, locale)}
                </option>
              ))}
            </select>
          )}

          {showSuggestedTarget && block.suggestedTarget?.rationale && (
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              {block.suggestedTarget.rationale}
            </p>
          )}

          {ex && (
            <div className="space-y-1">
              {editingExNote ? (
                <div className="flex items-center gap-1.5 pt-0.5">
                  <input
                    type="text"
                    value={exNoteDraft}
                    onChange={(e) => setExNoteDraft(e.target.value)}
                    placeholder={t('workout.strength.exerciseNotePlaceholder')}
                    aria-label={t('workout.strength.exerciseNoteAria')}
                    maxLength={500}
                    className="flex-1 min-w-0 h-9 rounded-lg bg-zinc-900 border border-emerald-500/40 px-2.5 text-base sm:text-xs text-zinc-100 focus-visible:ring-2 focus-visible:ring-emerald-400"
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
                    className="h-9 px-2.5 rounded-lg bg-emerald-500 text-zinc-950 text-[11px] font-semibold cursor-pointer disabled:opacity-50"
                  >
                    {t('workout.save')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingExNote(false)}
                    aria-label={t('workout.cancel')}
                    className="h-9 w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-800 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : ex.notes ? (
                <div className="flex items-start gap-1.5 text-[11px] text-zinc-300/90 leading-relaxed">
                  <span className="flex-1 min-w-0">
                    <span className="text-zinc-400">{t('workout.strength.exerciseNoteLabel')}</span>{' '}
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
                    className="p-1.5 rounded text-zinc-400 hover:text-emerald-300 shrink-0 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                  </button>
                </div>
              ) : null}

              {block.routineItemNotes && (
                <p className="text-[11px] text-emerald-300/80 leading-relaxed">
                  <span className="text-emerald-400/90">{t('workout.strength.routineNoteLabel')}</span>{' '}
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
                    className="min-h-9 px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-emerald-300 hover:bg-zinc-900/80 cursor-pointer"
                  >
                    <Edit3 className="w-3 h-3" />
                    <span>{t('workout.strength.addExerciseNoteBtn')}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowBlockNote((v) => !v)}
                  className="min-h-9 px-2.5 py-1.5 rounded-lg inline-flex items-center gap-1.5 text-[11px] text-zinc-400 hover:text-sky-300 hover:bg-zinc-900/80 cursor-pointer"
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
                  className="w-full h-9 rounded-lg bg-zinc-900/90 border border-sky-500/30 px-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-400 focus-visible:ring-2 focus-visible:ring-sky-400"
                />
              )}
            </div>
          )}

          {prevSession ? (
            <p className="text-[11px] text-zinc-400 leading-relaxed">
              {t('workout.strength.lastTime', { date: formatDateIso(prevSession.dateIso) })}
              {prevSession.sets
                .map((ps) =>
                  formatSetPerformance({
                    loadMode,
                    loadUnit,
                    weightKg: ps.weightKg,
                    loadLabel: ps.loadLabel,
                    reps: ps.reps,
                    locale,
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
          <button
            type="button"
            onClick={() => onRequestSubstituteBlock(bIdx)}
            aria-label={t('workout.substitute.btnAria', { name: ex?.name ?? fallbackName })}
            title={t('workout.substitute.btnTitle')}
            className="h-9 w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-emerald-300 hover:bg-zinc-900 active:bg-zinc-800 touch-manipulation cursor-pointer"
          >
            <ArrowLeftRight className="w-3.5 h-3.5" />
          </button>
          {totalBlocks > 1 && (
            <>
              <button
                type="button"
                disabled={bIdx === 0}
                onClick={() => onMoveBlock(bIdx, -1)}
                aria-label={t('workout.strength.moveUpAria', { name: ex?.name ?? fallbackName })}
                title={t('workout.strength.moveUpTitle')}
                className="h-9 w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 disabled:opacity-25 touch-manipulation cursor-pointer"
              >
                <ArrowUp className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                disabled={bIdx === totalBlocks - 1}
                onClick={() => onMoveBlock(bIdx, 1)}
                aria-label={t('workout.strength.moveDownAria', { name: ex?.name ?? fallbackName })}
                title={t('workout.strength.moveDownTitle')}
                className="h-9 w-9 flex items-center justify-center rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 disabled:opacity-25 touch-manipulation cursor-pointer"
              >
                <ArrowDown className="w-3.5 h-3.5" />
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => {
              const hasBlockData = block.sets.some((row) => row.isCompleted || row.dirtyByUser);
              if (hasBlockData) {
                onRequestDeleteBlock(bIdx);
                return;
              }
              onDeleteBlockDirect(bIdx);
            }}
            className="h-9 w-9 shrink-0 flex items-center justify-center rounded-lg text-zinc-400 hover:text-rose-400 hover:bg-zinc-900 active:bg-zinc-800 touch-manipulation cursor-pointer"
            title={t('workout.strength.removeBlockTitle')}
            aria-label={t('workout.strength.removeBlockAria', { name: ex?.name ?? fallbackName })}
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Vertical mobile-optimized set cards */}
      {canSuggestWarmup && (
        <div className="flex items-center justify-start">
          <button
            type="button"
            onClick={() => onInsertWarmupSets(bIdx)}
            className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-[11px] font-medium text-amber-200 cursor-pointer touch-manipulation"
          >
            <Flame className="w-3 h-3 shrink-0" />
            <span>{t('workout.warmup.insertBtn')}</span>
          </button>
        </div>
      )}
      <div className="space-y-2">
        {block.sets.map((s, sIdx) => {
          const prevSet = prevSession?.sets[sIdx] ?? null;
          const copyableWeight =
            loadMode === 'weight' || loadMode === 'assisted' || loadMode === 'custom_number'
              ? getCopyableWeightForSet(block.sets, sIdx, prevSet)
              : null;

          return (
            <StrengthSetRowCard
              key={s.uid}
              s={s}
              sIdx={sIdx}
              prevSet={prevSet}
              loadMode={loadMode}
              loadUnit={loadUnit}
              loadOptions={loadOptions}
              defaultLoadLabel={defaultLoadLabel}
              defaultReps={block.defaultReps ?? null}
              copyableWeight={copyableWeight}
              likelyWarmup={isLikelyWarmupSet(block.sets, sIdx, loadMode)}
              cadenceEnabled={cadenceEnabled}
              cycleSeconds={cycleSecondsByUid[s.uid] ?? null}
              onUpdateRow={handleUpdateRow}
              onDeleteRow={handleDeleteRow}
            />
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
        className="w-full h-10 rounded-xl border border-dashed border-zinc-800 hover:border-zinc-700 active:bg-zinc-900 bg-zinc-900/40 text-xs font-medium text-zinc-300 flex items-center justify-center gap-1.5 touch-manipulation select-none cursor-pointer"
      >
        <Plus className="w-3.5 h-3.5" />
        <span>{t('workout.strength.addSet')}</span>
      </button>
    </div>
  );
});
