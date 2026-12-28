import {
  MUSCLE_GROUP_VISUALS,
  MUSCLE_SUBGROUP_BY_ID,
} from '../../../shared/muscle-taxonomy.js';
import type { MuscleGroup, MuscleSubgroup } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import {
  getMuscleGroupLabel,
  getMuscleSubgroupLabel,
  getMuscleSubgroupShortLabel,
} from '../../i18n/domain-labels.js';

export interface MuscleBadgeProps {
  muscleGroup: MuscleGroup;
  subgroups?: ReadonlyArray<MuscleSubgroup>;
  size?: 'xs' | 'sm';
  showSubgroups?: boolean;
  suffix?: string | null;
  className?: string;
}

export function MuscleBadge({
  muscleGroup,
  subgroups,
  size = 'xs',
  showSubgroups = false,
  suffix = null,
  className = '',
}: MuscleBadgeProps) {
  const { locale } = useI18n();
  const visual = MUSCLE_GROUP_VISUALS[muscleGroup] ?? MUSCLE_GROUP_VISUALS.other;
  const label = getMuscleGroupLabel(muscleGroup, locale);
  const sizeCls = size === 'sm' ? 'px-2 py-0.5 text-[11px]' : 'px-1.5 py-0.5 text-[10px]';

  return (
    <span className={`inline-flex flex-wrap items-center gap-1 ${className}`}>
      <span
        className={`inline-flex items-center gap-1 rounded-full border font-medium leading-none shrink-0 ${sizeCls} ${visual.badgeCls}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${visual.dotCls}`} />
        <span>{label}</span>
        {suffix && <span className="opacity-80">{suffix}</span>}
      </span>
      {showSubgroups &&
        subgroups &&
        subgroups.map((sg) => {
          const def = MUSCLE_SUBGROUP_BY_ID[sg];
          if (!def) return null;
          return (
            <span
              key={sg}
              title={getMuscleSubgroupLabel(sg, locale)}
              className="inline-flex items-center px-1.5 py-0.5 rounded-md bg-zinc-900/90 border border-zinc-800 text-[10px] text-zinc-300 leading-none"
            >
              {getMuscleSubgroupShortLabel(sg, locale)}
            </span>
          );
        })}
    </span>
  );
}
