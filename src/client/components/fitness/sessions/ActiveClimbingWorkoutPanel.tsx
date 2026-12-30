import { useMemo, useState } from 'react';
import { Check, Copy, Mountain, Plus, Timer, TrendingUp, X } from 'lucide-react';
import { useOnlineStatus } from '../../../lib/offline-workout-queue.js';
import {
  CLIMBING_LEVEL_BY_ID,
  COMMON_CLIMBING_GRADES,
  computeClimbingRouteScore,
  NATURAL_CLIMB_LEVELS,
  normalizeClimbingColors,
  normalizeManualClimbingGrade,
} from '../../../../shared/climbing.js';
import type { ClimbingColorId } from '../../../../shared/types.js';
import {
  type ActiveWorkoutDraft,
  buildWarmupClimbingRoutes,
  computeSessionCadenceSnapshot,
  type DraftClimbingRoute,
  formatCycleDuration,
  getClimbingColorRole,
} from '../../../lib/active-workout.js';
import {
  getClimbingColorRoleMeta,
  getSuggestedActionMeta,
  makeUid,
} from '../../../lib/fitness-constants.js';
import { DateInput } from '../../DateInput.js';
import { LiveTacticalBriefingCard } from '../../health-coach/PreWorkoutBriefingCard.js';
import { TermTooltip } from '../../TermTooltip.js';
import { useToast } from '../../Toast.js';
import { useSettings } from '../../../lib/useSettings.js';
import { useI18n } from '../../../i18n/index.js';
import {
  formatLocalizedClimbingRouteLabel,
  formatLocalizedClimbingRouteShortBadge,
  getClimbingColorLabel,
  getClimbingLevelLabel,
} from '../../../i18n/domain-labels.js';
import { ElapsedWorkoutClock } from './ElapsedWorkoutClock.js';
import { InterSetCadenceTimer } from './InterSetCadenceTimer.js';
import { LiveRestTimerBar } from './LiveRestTimerBar.js';
import { WorkoutPerceivedDifficultyChips } from './WorkoutPerceivedDifficultyChips.js';

export interface ActiveClimbingWorkoutPanelProps {
  draft: ActiveWorkoutDraft;
  isSaving: boolean;
  showGoogleHealthLinkHint?: boolean;
  onChangeDraft: (next: ActiveWorkoutDraft | null) => void;
  onSave: (draft: ActiveWorkoutDraft) => void;
}

export function ActiveClimbingWorkoutPanel({
  draft,
  isSaving,
  showGoogleHealthLinkHint = false,
  onChangeDraft,
  onSave,
}: ActiveClimbingWorkoutPanelProps) {
  const toast = useToast();
  const isOnline = useOnlineStatus();
  const { t, locale } = useI18n();
  const [quickManualGradeInput, setQuickManualGradeInput] = useState('');
  const [isDateValid, setIsDateValid] = useState(true);
  const settingsQ = useSettings();
  const cadenceEnabled =
    (settingsQ.data?.workoutCadenceTimerEnabled ?? true) &&
    draft.recordItemTimestamps !== false &&
    !draft.editingWorkoutId;

  const cadence = useMemo(
    () =>
      computeSessionCadenceSnapshot(
        (draft.climbingRoutes ?? []).map((r) => ({
          uid: r.uid,
          isCompleted: r.isCompleted,
          completedAt: r.completedAt,
        }))
      ),
    [draft.climbingRoutes]
  );

  const liveClimbingStats = useMemo(() => {
    const routes = draft.climbingRoutes ?? [];
    let bestScore = 0;
    let bestLabel: string | null = null;
    const completed = routes.filter((r) => r.isCompleted);
    const pool = completed.length > 0 ? completed : routes;
    for (const r of pool) {
      const colors = normalizeClimbingColors(r.colors);
      const grade = normalizeManualClimbingGrade(r.manualGradeInput);
      const score = computeClimbingRouteScore(colors, grade);
      if (score > 0 && score >= bestScore) {
        bestScore = score;
        bestLabel = formatLocalizedClimbingRouteShortBadge({ colors, manualGrade: grade }, locale);
      }
    }
    return { totalRoutes: routes.length, completedRoutes: completed.length, bestLabel };
  }, [draft, locale]);

  const handleAddQuickManualGrade = () => {
    const norm = normalizeManualClimbingGrade(quickManualGradeInput);
    if (!norm) {
      toast.error(t('workout.climbing.invalidGrade'));
      return;
    }
    const newRoute: DraftClimbingRoute = {
      uid: makeUid(),
      colors: [],
      manualGradeInput: norm,
      attempts: 1,
      isCompleted: false,
      notes: '',
    };
    onChangeDraft({
      ...draft,
      climbingRoutes: [...(draft.climbingRoutes ?? []), newRoute],
    });
    setQuickManualGradeInput('');
  };

  return (
    <section className="rounded-2xl bg-zinc-900/90 border border-amber-500/40 px-3 pb-4 pt-0 sm:p-5 sm:pt-0 space-y-3.5 shadow-lg shadow-amber-950/10">
      {/* Sticky climbing status, rest timer & quick save bar */}
      <div className="sticky top-[calc(3rem+env(safe-area-inset-top))] md:top-0 z-20 -mx-3 px-3 py-2 sm:-mx-5 sm:px-5 sm:py-2.5 rounded-t-2xl bg-zinc-950/95 backdrop-blur-md border-b border-amber-500/30 space-y-2">
        <div className="flex items-center justify-between gap-2 min-w-0">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-flex items-center gap-1.5 text-xs font-mono px-2 py-1 rounded-lg bg-amber-500/15 text-amber-300 border border-amber-500/30 tabular-nums shrink-0">
              <Mountain className="w-3.5 h-3.5 text-amber-400" />
              {draft.editingWorkoutId ? (
                t('workout.climbing.editingRoutes')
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
                itemLabel={t('workout.routeOne')}
                accent="amber"
              />
            )}
            <div className="min-w-0 text-[11px] text-zinc-400 tabular-nums truncate">
              <span className="font-semibold text-zinc-200">
                {liveClimbingStats.completedRoutes}/{liveClimbingStats.totalRoutes}
              </span>{' '}
              {t('workout.routesLabel')}
              {liveClimbingStats.bestLabel && (
                <span className="text-amber-300 font-medium">
                  {t('workout.climbing.maxPrefix', { grade: liveClimbingStats.bestLabel })}
                </span>
              )}
            </div>
          </div>

          <button
            type="button"
            disabled={isSaving || !isDateValid || (draft.climbingRoutes?.length ?? 0) === 0}
            onClick={() => {
              if (!isDateValid) return;
              onSave(draft);
            }}
            className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 active:bg-amber-300 disabled:opacity-40 text-zinc-950 font-semibold text-xs shrink-0 touch-manipulation select-none cursor-pointer"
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
      </div>

      {/* Editable session name, date & duration */}
      <div className="grid grid-cols-1 sm:grid-cols-[1fr_148px_110px] gap-2 pt-0.5">
        <input
          type="text"
          value={draft.name}
          onChange={(e) => onChangeDraft({ ...draft, name: e.target.value })}
          placeholder={t('workout.climbing.namePlaceholder')}
          aria-label={t('workout.climbing.nameAria')}
          className="h-10 w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 text-base sm:text-sm font-semibold text-zinc-100 focus:outline-none focus:border-amber-500/60"
        />
        <DateInput
          value={draft.dateIso}
          allowClear={false}
          required
          ariaLabel={t('workout.climbing.dateAria')}
          wrapperClassName="w-full"
          className="h-10 w-full bg-zinc-950 border border-zinc-800 rounded-xl px-3 text-base sm:text-xs text-zinc-300 tabular-nums focus:outline-none focus:border-amber-500/60"
          onValidityChange={setIsDateValid}
          onChange={(iso) => {
            if (iso) onChangeDraft({ ...draft, dateIso: iso });
          }}
        />
        <div className="relative">
          <input
            type="text"
            inputMode="numeric"
            value={draft.manualDurationInput ?? ''}
            onChange={(e) => onChangeDraft({ ...draft, manualDurationInput: e.target.value })}
            placeholder={t('workout.climbing.durationAuto')}
            aria-label={t('workout.climbing.durationAria')}
            className="h-10 w-full bg-zinc-950 border border-zinc-800 rounded-xl pl-3 pr-9 text-base sm:text-xs text-zinc-200 tabular-nums focus:outline-none focus:border-amber-500/60"
          />
          <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-zinc-500">
            min
          </span>
        </div>
      </div>

      {showGoogleHealthLinkHint && (
        <p className="text-[11px] text-zinc-500">
          {t('workout.climbing.ghLinkHint')}
        </p>
      )}

      {/* Plan Pre-entreno de Escalada en vivo */}
      {!draft.editingWorkoutId && draft.climbingPlan && (() => {
        const plan = draft.climbingPlan;
        const actionMeta = getSuggestedActionMeta(plan.progressionAction, locale);
        const inRange =
          liveClimbingStats.totalRoutes >= plan.recommendedMinRoutes &&
          liveClimbingStats.totalRoutes <= plan.recommendedMaxRoutes;
        const overRange =
          liveClimbingStats.totalRoutes > plan.recommendedMaxRoutes &&
          (plan.progressionAction === 'deload' || plan.progressionAction === 'hold');
        const routeProgressCls = overRange
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/35'
          : inRange
            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
            : 'bg-zinc-900 text-zinc-300 border-zinc-800';
        const colorGroups: Array<{
          key: string;
          label: string;
          colors: ClimbingColorId[];
          cls: string;
          labelCls: string;
        }> = [
          {
            key: 'warmup',
            label: t('workout.climbing.warmup'),
            colors: plan.warmupColors,
            cls: 'bg-sky-500/10 border-sky-500/25 text-sky-200',
            labelCls: 'text-sky-300 font-medium',
          },
          {
            key: 'working',
            label: t('workout.climbing.block'),
            colors: plan.workingColors,
            cls: 'bg-amber-500/10 border-amber-500/25 text-amber-200',
            labelCls: 'text-amber-300 font-medium',
          },
          {
            key: 'project',
            label: t('workout.climbing.project'),
            colors: plan.projectColors,
            cls: 'bg-violet-500/10 border-violet-500/25 text-violet-200',
            labelCls: 'text-violet-300 font-medium',
          },
        ];

        return (
          <div className="rounded-2xl bg-zinc-950/85 border border-amber-500/25 p-3 sm:p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                <span
                  className={`inline-flex items-center gap-1 text-[10px] font-semibold px-2 py-0.5 rounded-full border ${actionMeta.cls}`}
                >
                  <TrendingUp className="w-3 h-3 shrink-0" />
                  <span>{t('workout.climbing.planToday', { action: actionMeta.label })}</span>
                </span>
                <span className="text-[11px] text-zinc-400 tabular-nums">
                  <TermTooltip termId="muscle_freshness">{t('workout.climbing.freshness')}</TermTooltip>
                  {t('workout.climbing.freshnessRest', { pct: plan.climbingMusclesFreshnessPct })}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5 text-[10px] tabular-nums">
                <span className={`px-2 py-0.5 rounded-full border font-semibold ${routeProgressCls}`}>
                  {liveClimbingStats.totalRoutes} / {plan.recommendedMinRoutes}-
                  {plan.recommendedMaxRoutes} {t('workout.routesLabel')}
                </span>
                <span className="px-2 py-0.5 rounded-full bg-zinc-900 border border-zinc-800 text-zinc-300">
                  {t('workout.climbing.maxAttemptsBadge', { n: plan.recommendedMaxAttempts })}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              {colorGroups
                .filter((g) => g.colors.length > 0)
                .map((g) => (
                  <span
                    key={g.key}
                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full border ${g.cls}`}
                  >
                    <span className={g.labelCls}>{g.label}:</span>
                    {g.colors.map((c) => (
                      <span key={c} className="inline-flex items-center gap-1">
                        <span
                          className="w-2 h-2 rounded-full border border-white/25"
                          style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                        />
                        <span>{getClimbingColorLabel(c, locale)}</span>
                      </span>
                    ))}
                  </span>
                ))}
            </div>

            <p className="text-[11px] text-zinc-300 leading-relaxed">{plan.guidance}</p>

            {(draft.climbingRoutes ?? []).length === 0 && plan.warmupColors.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => {
                    const warmups = buildWarmupClimbingRoutes(plan, makeUid);
                    onChangeDraft({
                      ...draft,
                      climbingRoutes: [...(draft.climbingRoutes ?? []), ...warmups],
                    });
                  }}
                  className="h-9 px-3 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/35 text-sky-200 text-xs font-semibold inline-flex items-center gap-1.5 touch-manipulation cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>
                    {t('workout.climbing.preloadWarmup', {
                      n: plan.warmupColors.length,
                      unit: plan.warmupColors.length === 1 ? t('workout.routeOne') : t('workout.routesLabel'),
                    })}
                  </span>
                </button>
              </div>
            )}

            <LiveTacticalBriefingCard briefing={draft.tacticalBriefing} />
          </div>
        );
      })()}

      {!draft.editingWorkoutId && !draft.climbingPlan && draft.tacticalBriefing?.llmAdvice && (
        <LiveTacticalBriefingCard briefing={draft.tacticalBriefing} />
      )}

      {/* Quick 1-tap Natural Climb color selector + manual grade */}
      <div className="rounded-2xl bg-zinc-950/85 border border-zinc-800/90 p-3 sm:p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-semibold text-zinc-200">
            {t('workout.climbing.quickAddTitle')}<TermTooltip termId="natural_climb">Natural Climb</TermTooltip>)
          </p>
          <span className="text-[11px] text-zinc-500">
            {t('workout.climbing.quickAddHint')}
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-1.5">
          {NATURAL_CLIMB_LEVELS.map((lvl) => {
            const role = !draft.editingWorkoutId
              ? getClimbingColorRole(draft.climbingPlan, lvl.id)
              : null;
            const roleMeta = role ? getClimbingColorRoleMeta(role, locale) : null;
            return (
              <button
                key={lvl.id}
                type="button"
                onClick={() => {
                  const newRoute: DraftClimbingRoute = {
                    uid: makeUid(),
                    colors: [lvl.id],
                    manualGradeInput: '',
                    attempts: 1,
                    isCompleted: false,
                    notes: '',
                  };
                  onChangeDraft({
                    ...draft,
                    climbingRoutes: [...(draft.climbingRoutes ?? []), newRoute],
                  });
                }}
                className={`relative rounded-xl bg-zinc-900/90 hover:bg-zinc-800 active:scale-[0.98] border px-2.5 py-2 text-left transition-all touch-manipulation select-none cursor-pointer space-y-0.5 ${
                  roleMeta ? roleMeta.buttonBorderCls : 'border-zinc-800 hover:border-zinc-700'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-3 h-3 rounded-full border border-white/25 shrink-0"
                      style={{ backgroundColor: lvl.hex }}
                    />
                    <span className="text-xs font-semibold text-zinc-100 truncate">
                      {getClimbingColorLabel(lvl.id, locale)}
                    </span>
                  </div>
                  {roleMeta && (
                    <span
                      className={`text-[9px] font-semibold px-1.5 py-0.2 rounded-full border shrink-0 ${roleMeta.badgeCls}`}
                    >
                      {roleMeta.label}
                    </span>
                  )}
                </div>
                <p className="text-[10px] text-zinc-400 truncate">
                  {getClimbingLevelLabel(lvl.id, locale)} · <span className="text-zinc-300 font-medium">{lvl.gradeRange}</span>
                </p>
              </button>
            );
          })}
        </div>

        {/* Manual grade input + common grade chips */}
        <div className="pt-1 border-t border-zinc-800/70 space-y-2">
          <div className="flex items-center gap-2">
            <input
              type="text"
              value={quickManualGradeInput}
              onChange={(e) => setQuickManualGradeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                  handleAddQuickManualGrade();
                }
              }}
              placeholder={t('workout.climbing.manualGradePlaceholder')}
              aria-label={t('workout.climbing.manualGradeAria')}
              className="flex-1 min-w-0 h-10 rounded-xl bg-zinc-900 border border-zinc-800 px-3 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/60"
            />
            <button
              type="button"
              onClick={handleAddQuickManualGrade}
              className="h-10 px-3.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-200 text-xs font-semibold shrink-0 touch-manipulation cursor-pointer"
            >
              {t('workout.climbing.addGradeBtn')}
            </button>
          </div>

          <div className="flex flex-wrap gap-1">
            {COMMON_CLIMBING_GRADES.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => {
                  const newRoute: DraftClimbingRoute = {
                    uid: makeUid(),
                    colors: [],
                    manualGradeInput: g,
                    attempts: 1,
                    isCompleted: false,
                    notes: '',
                  };
                  onChangeDraft({
                    ...draft,
                    climbingRoutes: [...(draft.climbingRoutes ?? []), newRoute],
                  });
                }}
                className="min-h-9 min-w-10 px-2.5 py-1.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] font-medium text-zinc-300 tabular-nums touch-manipulation cursor-pointer"
              >
                {g}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Routes list */}
      <div className="space-y-2.5">
        {(draft.climbingRoutes ?? []).length === 0 ? (
          <div className="rounded-xl bg-zinc-950/70 border border-dashed border-zinc-800 p-5 text-center text-xs text-zinc-500">
            {t('workout.climbing.emptyRoutes')}
          </div>
        ) : (
          (draft.climbingRoutes ?? []).map((route, rIdx) => {
            const normGrade = normalizeManualClimbingGrade(route.manualGradeInput);
            const hasInvalidGrade =
              route.manualGradeInput.trim().length > 0 && normGrade === null;
            const routeTitle = formatLocalizedClimbingRouteLabel(
              { colors: route.colors, manualGrade: normGrade },
              locale
            );

            const updateRoute = (patch: Partial<DraftClimbingRoute>) => {
              const nextRoutes = (draft.climbingRoutes ?? []).map((item, i) =>
                i === rIdx ? { ...item, ...patch } : item
              );
              onChangeDraft({ ...draft, climbingRoutes: nextRoutes });
            };

            const toggleColor = (colorId: ClimbingColorId) => {
              const exists = route.colors.includes(colorId);
              const nextColors = exists
                ? route.colors.filter((c) => c !== colorId)
                : normalizeClimbingColors([...route.colors, colorId]);
              updateRoute({ colors: nextColors });
            };

            return (
              <div
                key={route.uid}
                className={`rounded-2xl border p-3 sm:p-3.5 space-y-2.5 transition-colors ${
                  route.isCompleted
                    ? 'bg-zinc-950/90 border-amber-500/35'
                    : 'bg-zinc-950/70 border-zinc-800/90'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="h-7 px-2 inline-flex items-center rounded-lg bg-zinc-900 border border-zinc-800 text-xs font-semibold text-zinc-300 tabular-nums shrink-0">
                      R{rIdx + 1}
                    </span>
                    <div className="flex items-center gap-1 shrink-0">
                      {route.colors.map((c) => (
                        <span
                          key={c}
                          className="w-3 h-3 rounded-full border border-white/25"
                          style={{ backgroundColor: CLIMBING_LEVEL_BY_ID[c].hex }}
                        />
                      ))}
                    </div>
                    <span className="text-sm font-semibold text-zinc-100 truncate">
                      {routeTitle}
                    </span>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        const copy: DraftClimbingRoute = {
                          ...route,
                          uid: makeUid(),
                          colors: [...route.colors],
                        };
                        const next = [...(draft.climbingRoutes ?? [])];
                        next.splice(rIdx + 1, 0, copy);
                        onChangeDraft({ ...draft, climbingRoutes: next });
                      }}
                      title={t('workout.climbing.duplicateTitle')}
                      aria-label={`${t('workout.climbing.duplicateTitle')} (#${rIdx + 1})`}
                      className="min-h-9 px-2.5 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-zinc-300 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3 h-3" />
                      <span>+1</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const hasData =
                          route.colors.length > 0 ||
                          route.manualGradeInput.trim() !== '' ||
                          route.notes.trim() !== '';
                        if (hasData && !window.confirm(t('workout.climbing.confirmDeleteRoute', { n: rIdx + 1 }))) {
                          return;
                        }
                        const next = (draft.climbingRoutes ?? []).filter(
                          (_, i) => i !== rIdx
                        );
                        onChangeDraft({ ...draft, climbingRoutes: next });
                      }}
                      aria-label={t('workout.climbing.deleteRouteAria', { n: rIdx + 1 })}
                      className="h-10 w-10 rounded-lg flex items-center justify-center text-zinc-500 hover:text-rose-400 active:bg-zinc-800 touch-manipulation cursor-pointer"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Multi-color selector + inline manual grade */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {NATURAL_CLIMB_LEVELS.map((lvl) => {
                    const active = route.colors.includes(lvl.id);
                    return (
                      <button
                        key={lvl.id}
                        type="button"
                        onClick={() => toggleColor(lvl.id)}
                        aria-pressed={active}
                        title={`${getClimbingColorLabel(lvl.id, locale)} (${lvl.gradeRange})`}
                        className={`min-h-9 px-2.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 transition-colors touch-manipulation cursor-pointer ${
                          active
                            ? 'bg-zinc-800 border-amber-400/60 text-zinc-100'
                            : 'bg-zinc-900/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                        }`}
                      >
                        <span
                          className="w-2.5 h-2.5 rounded-full border border-white/25 shrink-0"
                          style={{ backgroundColor: lvl.hex }}
                        />
                        <span>{getClimbingColorLabel(lvl.id, locale)}</span>
                      </button>
                    );
                  })}

                  <input
                    type="text"
                    value={route.manualGradeInput}
                    onChange={(e) => updateRoute({ manualGradeInput: e.target.value })}
                    placeholder={t('workout.climbing.routeGradePlaceholder')}
                    aria-label={t('workout.climbing.routeGradeAria', { n: rIdx + 1 })}
                    className={`h-9 w-28 rounded-lg bg-zinc-900 border px-2.5 text-base sm:text-xs text-zinc-100 placeholder:text-zinc-500 focus:outline-none ${
                      hasInvalidGrade
                        ? 'border-rose-500/70'
                        : 'border-zinc-800 focus:border-amber-500/60'
                    }`}
                  />
                </div>

                {/* Attempts + completion toggle + optional note */}
                <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr_minmax(0,1fr)] gap-2 items-center">
                  <div className="inline-flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        updateRoute({ attempts: Math.max(1, route.attempts - 1) })
                      }
                      aria-label={t('workout.climbing.subAttemptAria', { n: rIdx + 1 })}
                      className="h-9 w-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer"
                    >
                      -1
                    </button>
                    <span className="h-9 min-w-[68px] px-2 inline-flex items-center justify-center rounded-lg bg-zinc-900/70 border border-zinc-800 text-xs font-medium text-zinc-200 tabular-nums">
                      {route.attempts} {route.attempts === 1 ? t('workout.climbing.attemptOne') : t('workout.climbing.attemptMany')}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateRoute({ attempts: Math.min(100, route.attempts + 1) })
                      }
                      aria-label={t('workout.climbing.addAttemptAria', { n: rIdx + 1 })}
                      className="h-9 w-9 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-xs font-semibold text-zinc-300 cursor-pointer"
                    >
                      +1
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      const nextDone = !route.isCompleted;
                      updateRoute({
                        isCompleted: nextDone,
                        completedAt: nextDone ? Math.floor(Date.now() / 1000) : null,
                      });
                    }}
                    aria-pressed={route.isCompleted}
                    className={`h-9 px-3 rounded-lg border text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors touch-manipulation cursor-pointer ${
                      route.isCompleted
                        ? 'bg-emerald-500/20 border-emerald-500/50 text-emerald-200'
                        : 'bg-zinc-900 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{route.isCompleted ? t('workout.climbing.topped') : t('workout.climbing.projectAttempt')}</span>
                  </button>

                  {cadenceEnabled &&
                    route.isCompleted &&
                    cadence.cycleSecondsByUid[route.uid] != null && (
                      <span
                        title={t('workout.climbing.cycleTitle')}
                        className="h-9 px-2 inline-flex items-center gap-1 rounded-lg bg-amber-500/10 border border-amber-500/25 text-[10px] font-mono text-amber-200 tabular-nums select-none"
                      >
                        <Timer className="w-3 h-3 shrink-0" />
                        {t('workout.strength.cycleLabel', { dur: formatCycleDuration(cadence.cycleSecondsByUid[route.uid]!) })}
                      </span>
                    )}

                  <input
                    type="text"
                    value={route.notes}
                    onChange={(e) => updateRoute({ notes: e.target.value })}
                    placeholder={t('workout.climbing.routeNotePlaceholder')}
                    aria-label={t('workout.climbing.routeNoteAria', { n: rIdx + 1 })}
                    className="h-9 w-full rounded-lg bg-zinc-900 border border-zinc-800 px-2.5 text-xs text-zinc-200 placeholder:text-zinc-500 focus:outline-none focus:border-amber-500/60"
                  />
                </div>
                {!draft.editingWorkoutId &&
                  draft.climbingPlan &&
                  route.attempts > draft.climbingPlan.recommendedMaxAttempts && (
                    <p className="text-[11px] text-amber-300/90">
                      {t('workout.climbing.overAttemptsWarn', { n: draft.climbingPlan.recommendedMaxAttempts })}
                    </p>
                  )}
              </div>
            );
          })
        )}
      </div>

      <input
        type="text"
        value={draft.notes}
        onChange={(e) => onChangeDraft({ ...draft, notes: e.target.value })}
        placeholder={t('workout.climbing.notesPlaceholder')}
        aria-label={t('workout.climbing.notesPlaceholder')}
        className="h-11 w-full rounded-xl bg-zinc-950 border border-zinc-800 px-3 text-base sm:text-xs text-zinc-200 focus:outline-none focus:border-amber-500/60"
      />

      <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2.5">
        <WorkoutPerceivedDifficultyChips
          value={draft.perceivedDifficulty ?? null}
          onChange={(next) => onChangeDraft({ ...draft, perceivedDifficulty: next })}
        />
      </div>

      {!draft.editingWorkoutId && (
        <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 px-3 py-2.5 space-y-1.5">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div className="min-w-0">
              <span className="text-xs font-medium text-zinc-200 flex items-center gap-1.5">
                <Timer className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                <span>{t('workout.climbing.saveTimestampsTitle')}</span>
              </span>
              <span className="block text-[11px] text-zinc-500">
                {t('workout.climbing.saveTimestampsHint')}
              </span>
            </div>
            <input
              type="checkbox"
              checked={draft.recordItemTimestamps !== false}
              onChange={(e) =>
                onChangeDraft({ ...draft, recordItemTimestamps: e.target.checked })
              }
              className="rounded border-zinc-700 bg-zinc-950 accent-amber-500 h-4 w-4 shrink-0"
            />
          </label>
          {cadence.likelyBatchLogged && draft.recordItemTimestamps !== false && (
            <p className="text-[11px] text-amber-300">
              {t('workout.climbing.batchLoggedWarn')}
            </p>
          )}
        </div>
      )}

      <div className="flex flex-col-reverse sm:flex-row sm:items-center sm:justify-between gap-2.5 pt-2 border-t border-zinc-800">
        <button
          type="button"
          onClick={() => {
            if (window.confirm(t('workout.climbing.confirmDiscard'))) {
              onChangeDraft(null);
            }
          }}
          className="h-10 px-3 rounded-xl text-xs text-zinc-400 hover:text-rose-300 hover:bg-zinc-950 touch-manipulation cursor-pointer"
        >
          {t('workout.discardDraft')}
        </button>

        <button
          type="button"
          disabled={isSaving || !isDateValid || (draft.climbingRoutes?.length ?? 0) === 0}
          onClick={() => {
            if (!isDateValid) return;
            onSave(draft);
          }}
          className="w-full sm:w-auto h-11 inline-flex items-center justify-center gap-2 px-5 rounded-xl bg-amber-500 hover:bg-amber-400 active:bg-amber-300 disabled:opacity-40 text-zinc-950 font-semibold text-sm sm:text-xs touch-manipulation select-none cursor-pointer"
        >
          <Check className="w-4 h-4" />
          <span>
            {isSaving
              ? t('workout.saving')
              : draft.editingWorkoutId
                ? t('workout.climbing.saveChangesBtn')
                : t('workout.climbing.finishBtn')}
          </span>
        </button>
      </div>
    </section>
  );
}
