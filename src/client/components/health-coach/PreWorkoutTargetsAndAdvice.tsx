import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Dumbbell,
  Loader2,
  Mountain,
  RefreshCw,
  Sparkles,
  TrendingUp,
} from 'lucide-react';
import { CLIMBING_LEVEL_BY_ID } from '../../../shared/climbing.js';
import type {
  CoachPreWorkoutBriefingDTO,
  CoachPreWorkoutLlmAdviceDTO,
} from '../../../shared/types.js';
import type { DraftTacticalBriefing } from '../../lib/active-workout.js';
import { getClimbingColorLabel } from '../../i18n/domain-labels.js';
import { useI18n } from '../../i18n/index.js';
import type { GlossaryTermId } from '../../lib/glossary.js';
import { InlineMarkdown } from '../InlineMarkdown.js';

function getSuggestedActionMeta(
  action: string,
  t: ReturnType<typeof useI18n>['t']
): { label: string; cls: string } {
  switch (action) {
    case 'push':
      return {
        label: t('coach.pre.action.push'),
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      };
    case 'deload':
      return {
        label: t('coach.pre.action.deload'),
        cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      };
    case 'new':
      return {
        label: t('coach.pre.action.new'),
        cls: 'bg-zinc-800 text-zinc-300 border-zinc-700',
      };
    default:
      return {
        label: t('coach.pre.action.hold'),
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      };
  }
}

export interface PreWorkoutTargetsAndAdviceProps {
  data: CoachPreWorkoutBriefingDTO;
  isClimbingSelected: boolean;
  targetRoutineName: string;
  showTargets: boolean;
  onToggleTargets: () => void;
  isGenerating: boolean;
  onGenerateAi: (forceRefresh: boolean) => void;
}

export function PreWorkoutTargetsAndAdvice({
  data,
  isClimbingSelected,
  targetRoutineName,
  showTargets,
  onToggleTargets,
  isGenerating,
  onGenerateAi,
}: PreWorkoutTargetsAndAdviceProps) {
  const { t, locale } = useI18n();

  return (
    <>
      {isClimbingSelected && data.climbingContext ? (
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80">
          <button
            type="button"
            onClick={onToggleTargets}
            className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-zinc-200 cursor-pointer"
          >
            <span className="inline-flex flex-wrap items-center gap-1.5 min-w-0 text-left">
              <Mountain className="w-3.5 h-3.5 text-amber-400 shrink-0" />
              <span>
                {t('coach.pre.climbingPlanTitle', {
                  pct: data.climbingContext.climbingMusclesFreshnessPct,
                })}
              </span>
              {(() => {
                const badge = getSuggestedActionMeta(data.climbingContext.progressionAction, t);
                return (
                  <span
                    className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border tabular-nums ${badge.cls}`}
                  >
                    {badge.label} ·{' '}
                    {t('coach.pre.climbingRoutesRange', {
                      min: data.climbingContext.recommendedMinRoutes,
                      max: data.climbingContext.recommendedMaxRoutes,
                    })}
                  </span>
                );
              })()}
            </span>
            {showTargets ? (
              <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
            ) : (
              <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
            )}
          </button>

          {showTargets && (
            <div className="px-3.5 pb-3 pt-2 border-t border-zinc-800/70 space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-500/10 border border-sky-500/25 text-sky-200">
                  <span className="text-sky-300 font-medium">{t('coach.pre.warmupLabel')}:</span>
                  {data.climbingContext.warmupColors.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full border border-white/25"
                        style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                      />
                      <span>{getClimbingColorLabel(c, locale)}</span>
                    </span>
                  ))}
                </span>

                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-200">
                  <span className="text-amber-300 font-medium">{t('coach.pre.workingLabel')}:</span>
                  {data.climbingContext.workingColors.map((c) => (
                    <span key={c} className="inline-flex items-center gap-1">
                      <span
                        className="w-2 h-2 rounded-full border border-white/25"
                        style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                      />
                      <span>{getClimbingColorLabel(c, locale)}</span>
                    </span>
                  ))}
                </span>

                {data.climbingContext.projectColors.length > 0 && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-violet-500/10 border border-violet-500/25 text-violet-200">
                    <span className="text-violet-300 font-medium">{t('coach.pre.projectLabel')}:</span>
                    {data.climbingContext.projectColors.map((c) => (
                      <span key={c} className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-full border border-white/25"
                          style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                        />
                        <span>{getClimbingColorLabel(c, locale)}</span>
                      </span>
                    ))}
                  </span>
                )}

                <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-300 tabular-nums">
                  {t('coach.pre.maxAttempts', { max: data.climbingContext.recommendedMaxAttempts })}
                </span>
              </div>

              <p className="text-zinc-200 leading-relaxed">{data.climbingContext.guidance}</p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-zinc-400">
                {data.climbingContext.lastDateIso ? (
                  <>
                    <span>
                      {t('coach.pre.lastSession')}:{' '}
                      <strong className="text-zinc-200">
                        {data.climbingContext.daysSinceLast === 0
                          ? t('coach.pre.today')
                          : data.climbingContext.daysSinceLast === 1
                            ? t('coach.pre.daysAgoOne')
                            : t('coach.pre.daysAgoMany', {
                                count: data.climbingContext.daysSinceLast,
                              })}
                      </strong>
                    </span>
                    <span>
                      {t('coach.pre.routesLabel')}:{' '}
                      <strong className="text-zinc-200">
                        {data.climbingContext.lastCompletedRoutes}/{data.climbingContext.lastTotalRoutes}
                      </strong>{' '}
                      {t('coach.pre.completedWord')}
                    </span>
                    {data.climbingContext.lastBestRouteLabel && (
                      <span>
                        {t('coach.pre.maxGrade')}:{' '}
                        <strong className="text-amber-300">
                          {data.climbingContext.lastBestRouteLabel}
                        </strong>
                      </span>
                    )}
                    <span>
                      {t('coach.pre.last14d')}:{' '}
                      <strong className="text-zinc-200">
                        {data.climbingContext.sessionsLast14d}{' '}
                        {data.climbingContext.sessionsLast14d === 1
                          ? t('coach.pre.sessionOne')
                          : t('coach.pre.sessionMany')}
                      </strong>
                    </span>
                  </>
                ) : (
                  <span>{t('coach.pre.noClimbingYet')}</span>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        data.exerciseTargets.length > 0 && (
          <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80">
            <button
              type="button"
              onClick={onToggleTargets}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              <span className="inline-flex items-center gap-1.5 min-w-0 text-left">
                <Dumbbell className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {t('coach.pre.targetsFor', {
                    name: targetRoutineName,
                    count: data.exerciseTargets.length,
                  })}
                </span>
              </span>
              {showTargets ? (
                <ChevronUp className="w-4 h-4 text-zinc-400 shrink-0" />
              ) : (
                <ChevronDown className="w-4 h-4 text-zinc-400 shrink-0" />
              )}
            </button>

            {showTargets && (
              <div className="px-3.5 pb-3 pt-1 border-t border-zinc-800/70 space-y-2">
                {data.exerciseTargets.map((target) => {
                  const badge = getSuggestedActionMeta(target.progressionAction, t);
                  return (
                    <div
                      key={target.exerciseId}
                      className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 sm:gap-2 text-xs py-1.5 border-b border-zinc-900 last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-zinc-100 truncate">{target.exerciseName}</p>
                        <p className="text-[11px] text-zinc-400">{target.rationale}</p>
                      </div>
                      <div className="flex flex-wrap items-center gap-2 shrink-0 tabular-nums">
                        {target.lastWeightKg != null && target.lastReps != null && (
                          <span className="text-[11px] text-zinc-500">
                            {t('coach.pre.lastShort')}: {target.lastWeightKg}kg × {target.lastReps}
                          </span>
                        )}
                        <span className={`text-[11px] font-semibold px-2 py-0.5 rounded-full border ${badge.cls}`}>
                          <TrendingUp className="w-3 h-3 inline mr-1" />
                          {target.recommendedWeightKg != null
                            ? `${target.recommendedWeightKg}kg × ${target.recommendedReps ?? '-'}`
                            : `${target.recommendedReps ?? '-'} reps`}
                          {target.recommendedRir != null ? ` · RIR ${target.recommendedRir}` : ''}{' '}
                          ({badge.label})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )
      )}

      <div className="pt-1 border-t border-zinc-800/80 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs font-medium text-violet-300 min-w-0">
            <Sparkles className="w-3.5 h-3.5 shrink-0" />
            <span>{t('coach.pre.title')}</span>
            {data.llmAdvice && data.llmModel && (
              <span className="text-[10px] text-zinc-500 font-normal">
                · {data.llmModel}
                {data.llmCached ? ' (cache)' : ''}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {data.llmAdvice && (data.llmLocale ?? 'es') !== locale && (
              <button
                type="button"
                disabled={isGenerating}
                onClick={() => onGenerateAi(true)}
                className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 border border-zinc-700 text-zinc-200 text-[11px] font-medium cursor-pointer disabled:opacity-50"
              >
                <RefreshCw className="w-3 h-3" />
                <span>{locale === 'en' ? t('coach.regen.toEn') : t('coach.regen.toEs')}</span>
              </button>
            )}

            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onGenerateAi(Boolean(data.llmAdvice))}
              className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500/15 hover:bg-violet-500/25 border border-violet-500/35 text-violet-200 text-xs font-medium cursor-pointer disabled:opacity-50"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : data.llmAdvice ? (
                <RefreshCw className="w-3.5 h-3.5" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              <span>
                {isGenerating
                  ? t('coach.live.thinking')
                  : data.llmAdvice
                    ? t('coach.pre.regenerateAi')
                    : t('coach.pre.generateAi')}
              </span>
            </button>
          </div>
        </div>

        {data.llmAdvice && <PreWorkoutLlmAdviceBox advice={data.llmAdvice} />}
      </div>
    </>
  );
}

export function PreWorkoutLlmAdviceBox({ advice }: { advice: CoachPreWorkoutLlmAdviceDTO }) {
  const seenTerms = new Set<GlossaryTermId>();
  return (
    <div className="rounded-xl bg-violet-500/5 border border-violet-500/20 p-3 space-y-2 text-xs">
      <p className="font-semibold text-zinc-100">
        <InlineMarkdown text={advice.headline} annotateGlossary seenTerms={seenTerms} />
      </p>
      <p className="text-zinc-300 leading-relaxed">
        <InlineMarkdown
          text={advice.strategySummary}
          annotateGlossary
          seenTerms={seenTerms}
          strongClassName="font-bold text-zinc-100"
        />
      </p>
      {advice.warnings.length > 0 && (
        <ul className="space-y-1 text-amber-200/90 list-disc list-inside">
          {advice.warnings.map((w, idx) => (
            <li key={idx}>
              <InlineMarkdown
                text={w}
                annotateGlossary
                seenTerms={seenTerms}
                strongClassName="font-bold text-amber-100"
              />
            </li>
          ))}
        </ul>
      )}
      {advice.adjustments.length > 0 && (
        <ul className="space-y-1 text-emerald-200/90 list-disc list-inside">
          {advice.adjustments.map((a, idx) => (
            <li key={idx}>
              <InlineMarkdown
                text={a}
                annotateGlossary
                seenTerms={seenTerms}
                strongClassName="font-bold text-emerald-100"
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LiveTacticalBriefingCard({
  briefing,
}: {
  briefing: DraftTacticalBriefing | null | undefined;
}) {
  const { t } = useI18n();
  const [open, setOpen] = useState(false);
  if (!briefing?.llmAdvice) return null;

  return (
    <div className="rounded-xl bg-violet-500/5 border border-violet-500/25">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between gap-2 text-xs text-left cursor-pointer"
      >
        <span className="inline-flex items-center gap-1.5 min-w-0 text-violet-200 font-medium">
          <Sparkles className="w-3.5 h-3.5 text-violet-400 shrink-0" />
          <span className="truncate">
            {t('coach.pre.liveTacticalTitle', { headline: briefing.llmAdvice.headline })}
          </span>
        </span>
        {open ? (
          <ChevronUp className="w-4 h-4 text-violet-300 shrink-0" />
        ) : (
          <ChevronDown className="w-4 h-4 text-violet-300 shrink-0" />
        )}
      </button>
      {open && (
        <div className="px-3 pb-3 pt-1 border-t border-violet-500/15">
          <PreWorkoutLlmAdviceBox advice={briefing.llmAdvice} />
        </div>
      )}
    </div>
  );
}
