import { memo } from 'react';
import { Check, Copy, Timer, X } from 'lucide-react';
import type { ExerciseLoadMode, FitnessExerciseDTO } from '../../../../shared/types.js';
import {
  type DraftSetRow,
  formatCycleDuration,
  formatKg,
  formatReps,
  formatSetPerformance,
  hasHalfRep,
  stepRepsInput,
  stepWeightInput,
  toggleHalfRepInput,
} from '../../../lib/active-workout.js';
import { SET_TYPE_META, SET_TYPE_ORDER } from '../../../lib/fitness-constants.js';
import { useI18n } from '../../../i18n/index.js';
import { TermTooltip } from '../../TermTooltip.js';
import { getLocalizedSetTypeLabel } from './strength-block-helpers.js';

export interface StrengthSetRowCardProps {
  s: DraftSetRow;
  sIdx: number;
  prevSet: NonNullable<FitnessExerciseDTO['previousSession']>['sets'][number] | null;
  loadMode: ExerciseLoadMode;
  loadUnit: string | null;
  loadOptions: ReadonlyArray<string>;
  defaultLoadLabel: string | null;
  defaultReps: number | null;
  copyableWeight: { weightKg: number } | null;
  likelyWarmup: boolean;
  cadenceEnabled: boolean;
  cycleSeconds: number | null;
  onUpdateRow: (sIdx: number, patch: Partial<DraftSetRow>, markDirty?: boolean) => void;
  onDeleteRow: (sIdx: number, row: DraftSetRow) => void;
}

export const StrengthSetRowCard = memo(function StrengthSetRowCard({
  s,
  sIdx,
  prevSet,
  loadMode,
  loadUnit,
  loadOptions,
  defaultLoadLabel,
  defaultReps,
  copyableWeight,
  likelyWarmup,
  cadenceEnabled,
  cycleSeconds,
  onUpdateRow,
  onDeleteRow,
}: StrengthSetRowCardProps) {
  const { t, locale } = useI18n();
  const isEn = locale === 'en';
  const typeMeta = SET_TYPE_META[s.setType];
  const typeLabel = getLocalizedSetTypeLabel(s.setType, locale);
  const setNum = sIdx + 1;

  const updateRow = (patch: Partial<DraftSetRow>, markDirty = false) => {
    onUpdateRow(sIdx, patch, markDirty);
  };

  const cycleSetType = () => {
    const nextIdx = (SET_TYPE_ORDER.indexOf(s.setType) + 1) % SET_TYPE_ORDER.length;
    updateRow({ setType: SET_TYPE_ORDER[nextIdx]! });
  };

  return (
    <div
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
            aria-label={
              isEn
                ? `Set ${setNum} type: ${typeLabel}. Tap to change`
                : `Tipo de serie ${setNum}: ${typeLabel}. Pulsa para cambiar`
            }
            title={t('workout.strength.setTypeTitle', { label: typeLabel })}
            className={`min-h-8 min-w-[36px] px-2 rounded-lg border text-xs font-semibold tabular-nums touch-manipulation select-none cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-400 ${typeMeta.badgeClass}`}
          >
            {s.setType === 'normal' ? `S${setNum}` : `${setNum}·${typeMeta.short}`}
          </button>

          {likelyWarmup && (
            <button
              type="button"
              onClick={() => updateRow({ setType: 'warmup' })}
              title={t('workout.strength.warmupHintTitle')}
              className="min-h-8 px-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-[11px] font-semibold text-amber-200 touch-manipulation select-none cursor-pointer focus-visible:ring-2 focus-visible:ring-amber-400"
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

          {cadenceEnabled && s.isCompleted && cycleSeconds != null && (
            <span
              title={t('workout.strength.cycleTitle')}
              className="h-7 px-2 inline-flex items-center gap-1 rounded-lg bg-sky-500/10 border border-sky-500/25 text-[10px] font-mono text-sky-200 tabular-nums select-none"
            >
              <Timer className="w-3 h-3 shrink-0" />
              {t('workout.strength.cycleLabel', { dur: formatCycleDuration(cycleSeconds) })}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <div className="inline-flex items-center gap-1 text-[10px] text-zinc-400">
            <TermTooltip termId="rir">RIR</TermTooltip>
            <input
              type="text"
              inputMode="decimal"
              value={s.rirInput}
              onChange={(e) => updateRow({ rirInput: e.target.value }, true)}
              placeholder="—"
              aria-label={t('workout.strength.rirAria', { n: setNum })}
              className="h-8 w-11 rounded-lg bg-zinc-950 border border-zinc-800 px-1 text-center text-base sm:text-xs text-zinc-200 tabular-nums focus:border-emerald-500/60 focus-visible:ring-2 focus-visible:ring-emerald-400/70"
            />
          </div>

          <button
            type="button"
            onClick={() => onDeleteRow(sIdx, s)}
            aria-label={t('workout.strength.deleteSetAria', { n: setNum })}
            className="h-10 w-10 rounded-lg flex items-center justify-center text-zinc-400 hover:text-rose-400 active:bg-zinc-800 touch-manipulation cursor-pointer focus-visible:ring-2 focus-visible:ring-rose-400"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Quick-copy load button when the set currently has no value */}
      {copyableWeight && (
        <button
          type="button"
          onClick={() => updateRow({ weightInput: formatKg(copyableWeight.weightKg) }, true)}
          className="w-full h-10 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 active:bg-amber-500/30 border border-amber-500/35 text-amber-200 text-xs font-semibold flex items-center justify-center gap-1.5 tabular-nums touch-manipulation select-none cursor-pointer focus-visible:ring-2 focus-visible:ring-amber-400"
        >
          <Copy className="w-3.5 h-3.5 shrink-0" />
          <span>
            {loadMode === 'custom_number'
              ? t('workout.strength.copyCustom', {
                  val: `${formatKg(copyableWeight.weightKg)}${loadUnit ? ` ${loadUnit}` : ''}`,
                })
              : loadMode === 'assisted'
                ? t('workout.strength.copyAssisted', { val: formatKg(copyableWeight.weightKg) })
                : t('workout.strength.copyWeight', { val: formatKg(copyableWeight.weightKg) })}
          </span>
        </button>
      )}

      {/* Subrow B: Load control adapted to exercise loadMode (wide mobile-friendly numeric input) */}
      {(loadMode === 'weight' || loadMode === 'assisted') && (
        <div className="space-y-1">
          <div className="flex items-center justify-between px-0.5 text-[10px] text-zinc-400">
            <span>{loadMode === 'assisted' ? t('workout.strength.assistedHint') : isEn ? 'Weight (kg)' : 'Peso (kg)'}</span>
          </div>
          <div className="grid grid-cols-[40px_44px_minmax(64px,1fr)_44px_40px] gap-1 items-center">
            <button
              type="button"
              onClick={() => updateRow({ weightInput: stepWeightInput(s.weightInput, -10) }, true)}
              aria-label={
                isEn ? `Subtract 10 kg set ${setNum}` : `Restar 10 kg serie ${setNum}`
              }
              className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
            >
              -10
            </button>
            <button
              type="button"
              onClick={() => updateRow({ weightInput: stepWeightInput(s.weightInput, -2.5) }, true)}
              aria-label={
                isEn ? `Subtract 2.5 kg set ${setNum}` : `Restar 2,5 kg serie ${setNum}`
              }
              className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
            >
              {isEn ? '-2.5' : '-2,5'}
            </button>
            <input
              type="text"
              inputMode="decimal"
              value={s.weightInput}
              onChange={(e) => updateRow({ weightInput: e.target.value }, true)}
              placeholder={prevSet ? formatKg(prevSet.weightKg) : 'kg'}
              aria-label={
                loadMode === 'assisted'
                  ? t('workout.strength.assistAria', { n: setNum })
                  : t('workout.strength.weightAria', { n: setNum })
              }
              className="h-10 w-full rounded-lg bg-zinc-950 border border-zinc-700/80 px-1.5 text-center text-base font-semibold text-zinc-100 tabular-nums focus:border-emerald-500/60 focus-visible:ring-2 focus-visible:ring-emerald-400/70"
            />
            <button
              type="button"
              onClick={() => updateRow({ weightInput: stepWeightInput(s.weightInput, 2.5) }, true)}
              aria-label={isEn ? `Add 2.5 kg set ${setNum}` : `Sumar 2,5 kg serie ${setNum}`}
              className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
            >
              {isEn ? '+2.5' : '+2,5'}
            </button>
            <button
              type="button"
              onClick={() => updateRow({ weightInput: stepWeightInput(s.weightInput, 10) }, true)}
              aria-label={isEn ? `Add 10 kg set ${setNum}` : `Sumar 10 kg serie ${setNum}`}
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
            <span className="block text-[10px] uppercase tracking-wider text-zinc-400 px-0.5">
              {loadUnit}
            </span>
          )}
          <div
            className={
              loadOptions.length === 2 ? 'grid grid-cols-2 gap-1.5' : 'flex flex-wrap gap-1.5'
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
        <div className="space-y-1">
          {loadUnit && (
            <span className="block text-[10px] text-zinc-400 px-0.5">{loadUnit}</span>
          )}
          <div className="grid grid-cols-[52px_minmax(64px,1fr)_52px] gap-1.5 items-center">
            <button
              type="button"
              onClick={() => updateRow({ weightInput: stepWeightInput(s.weightInput, -1) }, true)}
              aria-label={
                isEn
                  ? `Subtract 1 ${loadUnit ?? 'unit'} set ${setNum}`
                  : `Restar 1 ${loadUnit ?? 'unidad'} serie ${setNum}`
              }
              className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
            >
              -1
            </button>
            <input
              type="text"
              inputMode="decimal"
              value={s.weightInput}
              onChange={(e) => updateRow({ weightInput: e.target.value }, true)}
              placeholder={prevSet ? formatKg(prevSet.weightKg) : '0'}
              aria-label={
                isEn
                  ? `${loadUnit ?? 'Value'} set ${setNum}`
                  : `${loadUnit ?? 'Valor'} serie ${setNum}`
              }
              className="h-10 w-full rounded-lg bg-zinc-950 border border-zinc-700/80 px-2 text-center text-base font-semibold text-zinc-100 tabular-nums focus:border-emerald-500/60 focus-visible:ring-2 focus-visible:ring-emerald-400/70"
            />
            <button
              type="button"
              onClick={() => updateRow({ weightInput: stepWeightInput(s.weightInput, 1) }, true)}
              aria-label={
                isEn
                  ? `Add 1 ${loadUnit ?? 'unit'} set ${setNum}`
                  : `Sumar 1 ${loadUnit ?? 'unidad'} serie ${setNum}`
              }
              className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
            >
              +1
            </button>
          </div>
        </div>
      )}

      {/* Subrow C: Reps with -1 / wide input / +1 / +½ + Complete button */}
      <div className="space-y-1">
        <div className="flex items-center justify-between px-0.5 text-[10px] text-zinc-400">
          <span>{isEn ? 'Reps' : 'Repeticiones'}</span>
        </div>
        <div className="grid grid-cols-[40px_minmax(52px,1fr)_40px_42px_68px] sm:grid-cols-[48px_minmax(64px,1fr)_48px_52px_96px] gap-1 sm:gap-1.5 items-center">
          <button
            type="button"
            onClick={() => updateRow({ repsInput: stepRepsInput(s.repsInput, -1) }, true)}
            aria-label={isEn ? `Subtract 1 rep set ${setNum}` : `Restar 1 repetición serie ${setNum}`}
            className="h-10 rounded-lg bg-zinc-950 hover:bg-zinc-800 active:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums touch-manipulation select-none cursor-pointer"
          >
            -1
          </button>
          <input
            type="text"
            inputMode="decimal"
            value={s.repsInput}
            onChange={(e) => updateRow({ repsInput: e.target.value }, true)}
            placeholder={prevSet ? formatReps(prevSet.reps) : String(defaultReps ?? 8)}
            aria-label={isEn ? `Reps set ${setNum}` : `Repeticiones serie ${setNum}`}
            className="h-10 w-full rounded-lg bg-zinc-950 border border-zinc-700/80 px-1.5 text-center text-base font-semibold text-zinc-100 tabular-nums focus:border-emerald-500/60 focus-visible:ring-2 focus-visible:ring-emerald-400/70"
          />
          <button
            type="button"
            onClick={() => updateRow({ repsInput: stepRepsInput(s.repsInput, 1) }, true)}
            aria-label={isEn ? `Add 1 rep set ${setNum}` : `Sumar 1 repetición serie ${setNum}`}
            className="h-10 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 active:bg-emerald-500/30 border border-emerald-500/30 text-xs font-semibold text-emerald-200 tabular-nums touch-manipulation select-none cursor-pointer"
          >
            +1
          </button>

          <button
            type="button"
            onClick={() => updateRow({ repsInput: toggleHalfRepInput(s.repsInput) }, true)}
            aria-pressed={hasHalfRep(s.repsInput)}
            aria-label={t('workout.strength.halfRepAria', { n: setNum })}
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
                    : String(defaultReps ?? 8)
                  : s.repsInput;
              updateRow({
                isCompleted: nextDone,
                completedAt: nextDone ? Math.floor(Date.now() / 1000) : null,
                weightInput: autoWeight,
                loadLabel: autoLoadLabel,
                repsInput: autoReps,
              });
            }}
            aria-pressed={s.isCompleted}
            aria-label={t('workout.strength.completeSetAria', { n: setNum })}
            className={`h-10 rounded-lg flex items-center justify-center gap-1 text-xs font-semibold transition-colors touch-manipulation select-none cursor-pointer focus-visible:ring-2 focus-visible:ring-emerald-400 ${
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
    </div>
  );
});
