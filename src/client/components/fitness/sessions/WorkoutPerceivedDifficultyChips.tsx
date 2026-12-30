import type { WorkoutPerceivedDifficulty } from '../../../../shared/types.js';
import { useI18n } from '../../../i18n/index.js';
import type { TranslationKey } from '../../../i18n/types.js';

export const PERCEIVED_DIFFICULTY_ORDER: ReadonlyArray<WorkoutPerceivedDifficulty> = [
  'easy',
  'just_right',
  'hard',
  'max_effort',
];

const CHIP_META: Record<
  WorkoutPerceivedDifficulty,
  {
    labelKey: TranslationKey;
    activeCls: string;
    badgeCls: string;
  }
> = {
  easy: {
    labelKey: 'workout.difficulty.easy',
    activeCls: 'bg-sky-500/20 border-sky-400/50 text-sky-200',
    badgeCls: 'bg-sky-500/15 border-sky-500/30 text-sky-300',
  },
  just_right: {
    labelKey: 'workout.difficulty.justRight',
    activeCls: 'bg-emerald-500/20 border-emerald-400/50 text-emerald-200',
    badgeCls: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
  },
  hard: {
    labelKey: 'workout.difficulty.hard',
    activeCls: 'bg-amber-500/20 border-amber-400/50 text-amber-200',
    badgeCls: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
  },
  max_effort: {
    labelKey: 'workout.difficulty.maxEffort',
    activeCls: 'bg-rose-500/20 border-rose-400/50 text-rose-200',
    badgeCls: 'bg-rose-500/15 border-rose-500/30 text-rose-300',
  },
};

export function WorkoutPerceivedDifficultyBadge({
  value,
}: {
  value: WorkoutPerceivedDifficulty | null | undefined;
}) {
  const { t } = useI18n();
  if (!value) return null;
  const meta = CHIP_META[value];
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border ${meta.badgeCls}`}
    >
      {t(meta.labelKey)}
    </span>
  );
}

export interface WorkoutPerceivedDifficultyChipsProps {
  value: WorkoutPerceivedDifficulty | null | undefined;
  onChange: (next: WorkoutPerceivedDifficulty | null) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}

export function WorkoutPerceivedDifficultyChips({
  value,
  onChange,
  disabled = false,
  compact = false,
  label,
}: WorkoutPerceivedDifficultyChipsProps) {
  const { t } = useI18n();

  return (
    <div className={compact ? 'flex flex-wrap items-center gap-1.5' : 'space-y-1.5'}>
      {label !== '' && (
        <span className="text-[11px] font-medium text-zinc-400 mr-1">
          {label ?? t('workout.difficulty.prompt')}
        </span>
      )}
      <div className="flex flex-wrap items-center gap-1.5">
        {PERCEIVED_DIFFICULTY_ORDER.map((id) => {
          const meta = CHIP_META[id];
          const active = value === id;
          return (
            <button
              key={id}
              type="button"
              disabled={disabled}
              onClick={() => onChange(active ? null : id)}
              aria-pressed={active}
              className={`inline-flex items-center rounded-full border font-medium transition-colors touch-manipulation cursor-pointer disabled:opacity-50 ${
                compact ? 'min-h-9 px-3 py-1.5 text-[11px]' : 'min-h-10 px-3.5 py-2 text-xs'
              } ${
                active
                  ? meta.activeCls
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200 hover:border-zinc-700'
              }`}
            >
              {t(meta.labelKey)}
            </button>
          );
        })}
      </div>
    </div>
  );
}
