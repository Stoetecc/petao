import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import {
  ArrowLeftRight,
  Check,
  Loader2,
  Plus,
  SlidersHorizontal,
  Sparkles,
} from 'lucide-react';
import type {
  CoachRoutineAdvisorResponseDTO,
  MuscleSubgroup,
  RoutinePatchProposalDTO,
} from '../../../../shared/types.js';
import { apiFetch } from '../../../lib/api.js';
import { getEquipmentLabel } from '../../../lib/fitness-constants.js';
import { useToast } from '../../Toast.js';
import { MuscleBadge } from '../MuscleBadge.js';
import { ExerciseSearchButton } from '../ExerciseSearchButton.js';
import { useInvalidateFitness } from '../useFitnessOverview.js';
import { useI18n } from '../../../i18n/index.js';
import { getMuscleSubgroupLabel } from '../../../i18n/domain-labels.js';

const PATCH_KIND_META: Record<
  RoutinePatchProposalDTO['kind'],
  { labelKey: 'patch.kind.add' | 'patch.kind.swap' | 'patch.kind.adjust_sets'; badgeCls: string; icon: typeof Plus }
> = {
  add: {
    labelKey: 'patch.kind.add',
    badgeCls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
    icon: Plus,
  },
  swap: {
    labelKey: 'patch.kind.swap',
    badgeCls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
    icon: ArrowLeftRight,
  },
  adjust_sets: {
    labelKey: 'patch.kind.adjust_sets',
    badgeCls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    icon: SlidersHorizontal,
  },
};

export interface RoutinePatchCardsProps {
  patches: ReadonlyArray<RoutinePatchProposalDTO>;
  accent?: 'orange' | 'violet';
  emptyMessage?: string;
  onIgnoreSubgroup?: (subgroup: MuscleSubgroup) => void;
  hideAdvisor?: boolean;
}

export function RoutinePatchCards({
  patches,
  accent = 'orange',
  emptyMessage,
  onIgnoreSubgroup,
  hideAdvisor = false,
}: RoutinePatchCardsProps) {
  const toast = useToast();
  const { t, locale } = useI18n();
  const resolvedEmptyMessage = emptyMessage ?? t('patch.emptyDefault');
  const invalidateAllFitness = useInvalidateFitness();

  const [appliedPatchIds, setAppliedPatchIds] = useState<string[]>([]);
  const [applyingId, setApplyingId] = useState<string | null>(null);
  const [advisorOpen, setAdvisorOpen] = useState(false);
  const [advisorGoal, setAdvisorGoal] = useState('');
  const [advisorResult, setAdvisorResult] = useState<CoachRoutineAdvisorResponseDTO | null>(null);

  const applyPatchMut = useMutation({
    mutationFn: async (patch: RoutinePatchProposalDTO) => {
      setApplyingId(patch.id);
      return apiFetch<{ routine: { name: string }; createdExerciseId: number | null }>(
        `/api/fitness/routines/${patch.routineId}/apply-patch`,
        {
          method: 'POST',
          body: JSON.stringify({
            kind: patch.kind,
            exerciseId: patch.exerciseId,
            librarySlug: patch.librarySlug,
            replaceRoutineItemId: patch.replaceRoutineItemId,
            targetSets: patch.targetSets,
            targetRepsMin: patch.targetRepsMin,
            targetRepsMax: patch.targetRepsMax,
          }),
        }
      );
    },
    onSuccess: (res, patch) => {
      setAppliedPatchIds((prev) => (prev.includes(patch.id) ? prev : [...prev, patch.id]));
      toast.success(
        res.createdExerciseId
          ? t('patch.toastAppliedAdded', {
              routine: res.routine.name,
              exercise: patch.exerciseName,
            })
          : t('patch.toastApplied', { routine: res.routine.name })
      );
      invalidateAllFitness(res.createdExerciseId);
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('patch.toastApplyError'));
    },
    onSettled: () => {
      setApplyingId(null);
    },
  });

  const advisorMut = useMutation({
    mutationFn: () =>
      apiFetch<CoachRoutineAdvisorResponseDTO>('/api/health-coach/routine-advisor', {
        method: 'POST',
        body: JSON.stringify({
          userGoal: advisorGoal.trim() || undefined,
        }),
      }),
    onSuccess: (data) => {
      setAdvisorResult(data);
      toast.success(t('patch.toastAdvisorDone', { n: data.patches.length }));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('patch.toastAdvisorError'));
    },
  });

  const accentBtnCls =
    accent === 'violet'
      ? 'bg-violet-500/15 hover:bg-violet-500/25 border-violet-500/35 text-violet-200'
      : 'bg-orange-500/15 hover:bg-orange-500/25 border-orange-500/35 text-orange-200';

  const renderPatchList = (list: ReadonlyArray<RoutinePatchProposalDTO>) => (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-2.5">
      {list.map((patch) => {
        const meta = PATCH_KIND_META[patch.kind];
        const Icon = meta.icon;
        const isApplied = appliedPatchIds.includes(patch.id);
        const isBusy = applyingId === patch.id && applyPatchMut.isPending;
        const repsTxt = patch.targetRepsMax
          ? `${patch.targetRepsMin}-${patch.targetRepsMax}`
          : `${patch.targetRepsMin}`;

        return (
          <div
            key={patch.id}
            className="rounded-xl bg-zinc-950/85 border border-zinc-800/90 p-3 flex flex-col justify-between gap-2.5"
          >
            <div className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: patch.routineColor }}
                  />
                  <span className="text-xs font-semibold text-zinc-100 truncate">
                    {patch.routineName}
                  </span>
                </div>
                <span
                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${meta.badgeCls}`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{t(meta.labelKey)}</span>
                  {patch.source === 'llm' && (
                    <span className="opacity-80">· {t('patch.aiBadge')}</span>
                  )}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <MuscleBadge muscleGroup={patch.muscleGroup} />
                <span className="text-[11px] font-medium text-zinc-200">
                  {getMuscleSubgroupLabel(patch.targetSubgroup, locale)}
                </span>
              </div>

              <div className="rounded-lg bg-zinc-900/75 border border-zinc-800/80 px-2.5 py-2 text-xs space-y-1">
                {patch.kind === 'swap' && patch.replaceExerciseName ? (
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-zinc-400 line-through">{patch.replaceExerciseName}</span>
                    <span className="text-zinc-500">→</span>
                    <span className="font-semibold text-zinc-100">{patch.exerciseName}</span>
                    <ExerciseSearchButton exerciseName={patch.exerciseName} />
                  </div>
                ) : (
                  <div className="flex items-center gap-1 font-semibold text-zinc-100">
                    <span>
                      {patch.kind === 'add' ? '+ ' : ''}
                      {patch.exerciseName}
                    </span>
                    <ExerciseSearchButton exerciseName={patch.exerciseName} />
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-2 text-[11px] text-zinc-400 tabular-nums">
                  <span>
                    {patch.targetSets} × {repsTxt} reps
                  </span>
                  {patch.equipment && <span>· {getEquipmentLabel(patch.equipment, locale)}</span>}
                  {patch.deltaSets !== 0 && (
                    <span
                      className={
                        patch.deltaSets > 0 ? 'text-emerald-300 font-medium' : 'text-amber-300'
                      }
                    >
                      ({patch.deltaSets > 0 ? `+${patch.deltaSets}` : patch.deltaSets}{' '}
                      {t('patch.setsShort')})
                    </span>
                  )}
                  {patch.librarySlug && patch.exerciseId == null && (
                    <span className="text-[10px] px-1.5 py-0.2 rounded bg-zinc-800 text-zinc-300">
                      {t('patch.addedToCatalog')}
                    </span>
                  )}
                </div>
              </div>

              <p className="text-[11px] text-zinc-400 leading-relaxed">{patch.reason}</p>
            </div>

            <div className="flex items-center justify-between gap-2 pt-1">
              {onIgnoreSubgroup && patch.source === 'procedural' ? (
                <button
                  type="button"
                  onClick={() => onIgnoreSubgroup(patch.targetSubgroup)}
                  className="text-[11px] text-zinc-500 hover:text-zinc-300 underline underline-offset-2 cursor-pointer transition-colors"
                >
                  {t('patch.ignoreSubgroup')}
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                disabled={isApplied || applyPatchMut.isPending}
                onClick={() => applyPatchMut.mutate(patch)}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer disabled:opacity-50 ${
                  isApplied
                    ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                    : accentBtnCls
                }`}
              >
                {isBusy ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t('patch.applying')}</span>
                  </>
                ) : isApplied ? (
                  <>
                    <Check className="w-3.5 h-3.5" />
                    <span>{t('patch.applied')}</span>
                  </>
                ) : (
                  <span>{t('patch.applyBtn')}</span>
                )}
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="space-y-3">
      {patches.length === 0 ? (
        <p className="text-xs text-zinc-500 py-2">{resolvedEmptyMessage}</p>
      ) : (
        renderPatchList(patches)
      )}

      {/* Optional specialized LLM routine architect */}
      {!hideAdvisor && (
        <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              <span>{t('patch.advisorTitle')}</span>
            </p>
            <p className="text-[11px] text-zinc-500">
              {t('patch.advisorSubtitle')}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setAdvisorOpen((v) => !v)}
            className="px-2.5 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/30 text-violet-200 text-xs font-medium cursor-pointer"
          >
            {advisorOpen ? t('patch.advisorHide') : t('patch.advisorOpen')}
          </button>
        </div>

        {advisorOpen && (
          <div className="space-y-2.5 pt-1 border-t border-zinc-800/80">
            <div className="flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                value={advisorGoal}
                onChange={(e) => setAdvisorGoal(e.target.value)}
                placeholder={t('patch.advisorPlaceholder')}
                className="flex-1 rounded-xl bg-zinc-900 border border-zinc-800 px-3 py-2 text-xs text-zinc-200"
              />
              <button
                type="button"
                disabled={advisorMut.isPending}
                onClick={() => advisorMut.mutate()}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs shrink-0 cursor-pointer"
              >
                {advisorMut.isPending ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    <span>{t('patch.advisorRunning')}</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>{t('patch.advisorRunBtn')}</span>
                  </>
                )}
              </button>
            </div>

            {advisorResult && (
              <div className="space-y-2.5 pt-1">
                <div className="rounded-xl bg-violet-500/10 border border-violet-500/25 p-3 space-y-1.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-violet-300/80">
                    <span>{t('patch.advisorModel', { model: advisorResult.model })}</span>
                    <span className="tabular-nums">{advisorResult.ms} ms</span>
                  </div>
                  <p className="text-xs text-zinc-100 leading-relaxed">{advisorResult.summary}</p>
                  <ul className="list-disc pl-4 space-y-0.5 text-[11px] text-zinc-300">
                    {advisorResult.rationaleBullets.map((b, i) => (
                      <li key={i}>{b}</li>
                    ))}
                  </ul>
                </div>

                {advisorResult.patches.length > 0 ? (
                  renderPatchList(advisorResult.patches)
                ) : (
                  <p className="text-xs text-zinc-500">
                    {t('patch.advisorNoChanges')}
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
      )}
    </div>
  );
}
