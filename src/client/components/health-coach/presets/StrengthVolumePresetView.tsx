import { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Mountain } from 'lucide-react';
import { MUSCLE_GROUP_VISUALS } from '../../../../shared/muscle-taxonomy.js';
import type {
  CoachAnalyticsResponseDTO,
  CoachExerciseTrendCardDTO,
  SubgroupCoverageStatus,
} from '../../../../shared/types.js';
import {
  getMuscleGroupLabel,
  getMuscleSubgroupLabel,
  getTrendLabelText,
} from '../../../i18n/domain-labels.js';
import { useI18n } from '../../../i18n/index.js';
import type { TranslationKey } from '../../../i18n/types.js';
import { formatDateIso, formatNumber } from '../../../lib/format.js';
import { MuscleBadge } from '../../fitness/MuscleBadge.js';
import { RoutinePatchCards } from '../../fitness/routines/RoutinePatchCards.js';
import { AnnotatedText, TermTooltip } from '../../TermTooltip.js';
import { ClimbingAnalyticsCard } from './ClimbingAnalyticsCard.js';
import { CardioRoutesAnalyticsCard } from './CardioRoutesAnalyticsCard.js';

const TREND_BADGES: Record<
  CoachExerciseTrendCardDTO['trend'],
  { cls: string; stroke: string }
> = {
  progresando: {
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    stroke: '#34d399',
  },
  estable: {
    cls: 'bg-zinc-800 text-zinc-300 border-zinc-700',
    stroke: '#a1a1aa',
  },
  estancado: {
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
    stroke: '#fbbf24',
  },
  bajon_puntual: {
    cls: 'bg-zinc-800/90 text-zinc-400 border-zinc-700/80',
    stroke: '#71717a',
  },
  retroceso: {
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
    stroke: '#fb7185',
  },
};

const SUBGROUP_STATUS_META: Record<
  SubgroupCoverageStatus,
  { labelKey: TranslationKey; cls: string }
> = {
  covered: {
    labelKey: 'preset.strength.sgStatusCovered',
    cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  },
  synergy_covered: {
    labelKey: 'preset.strength.sgStatusSynergy',
    cls: 'bg-teal-500/15 text-teal-300 border-teal-500/35',
  },
  understimulated: {
    labelKey: 'preset.strength.sgStatusUnder',
    cls: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
  },
  indirect_only: {
    labelKey: 'preset.strength.sgStatusIndirect',
    cls: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  },
  adherence_gap: {
    labelKey: 'preset.strength.sgStatusAdherence',
    cls: 'bg-violet-500/15 text-violet-300 border-violet-500/35',
  },
  structural_gap: {
    labelKey: 'preset.strength.sgStatusStructural',
    cls: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  },
};

export function StrengthVolumePresetView({
  data,
}: {
  data: CoachAnalyticsResponseDTO['presets']['strengthVolume'];
}) {
  const { locale, t } = useI18n();
  const { kpis, activities, muscleGroups, exerciseTrends, deloadWeeks, climbing, cardio, subgroupAudit } =
    data;
  const [subgroupFilter, setSubgroupFilter] = useState<'gaps' | 'antagonists' | 'all'>('gaps');

  const localizedMuscleGroups = useMemo(
    () =>
      muscleGroups.map((mg) => ({
        ...mg,
        label: getMuscleGroupLabel(mg.muscleGroup, locale),
      })),
    [muscleGroups, locale]
  );

  const filteredSubgroups = useMemo(() => {
    if (!subgroupAudit) return [];
    const list = subgroupAudit.subgroups.filter((s) => {
      if (subgroupFilter === 'gaps') {
        return s.auditedInPreset && s.status !== 'covered' && s.status !== 'synergy_covered';
      }
      if (subgroupFilter === 'antagonists') return s.isClimbingAntagonist;
      return true;
    });
    return [...list].sort(
      (a, b) => b.priorityScore - a.priorityScore || a.executedEffectiveWeeklySets - b.executedEffectiveWeeklySets
    );
  }, [subgroupAudit, subgroupFilter]);

  const subgroupCounts = useMemo(() => {
    if (!subgroupAudit) return { covered: 0, lowOrIndirect: 0, untrained: 0 };
    let covered = 0;
    let lowOrIndirect = 0;
    let untrained = 0;
    for (const s of subgroupAudit.subgroups) {
      if (!s.auditedInPreset) continue;
      if (s.status === 'covered' || s.status === 'synergy_covered') covered += 1;
      else if (s.status === 'indirect_only' || s.status === 'understimulated') lowOrIndirect += 1;
      else untrained += 1;
    }
    return { covered, lowOrIndirect, untrained };
  }, [subgroupAudit]);

  return (
    <div className="space-y-4">
      {/* KPI cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">{t('preset.strength.loadSessions')}</div>
          <div className="text-xl font-bold text-zinc-100">{kpis.workoutsCount}</div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.strength.prev')}: {kpis.prevWorkoutsCount ?? '—'} ·{' '}
            {t('preset.strength.lastWorkout')}:{' '}
            {kpis.daysSinceLastWorkout != null
              ? t('preset.strength.daysAgo', { days: kpis.daysSinceLastWorkout })
              : '—'}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="effective_sets">{t('preset.strength.effectiveSets')}</TermTooltip>{' '}
            / <TermTooltip termId="pr">PRs</TermTooltip>
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {kpis.effectiveSets}{' '}
            <span className="text-xs font-semibold text-emerald-400">
              {kpis.prCount > 0 ? (
                <>
                  · {kpis.prCount} <TermTooltip termId="pr">PR</TermTooltip>
                </>
              ) : (
                ''
              )}
            </span>
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.strength.prev')}: {kpis.prevEffectiveSets ?? '—'} ·{' '}
            <TermTooltip termId="rir">RIR</TermTooltip> {t('preset.strength.avgLabel')}:{' '}
            {kpis.avgRir ?? '—'}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="tonnage">{t('preset.strength.tonnage')}</TermTooltip>
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {formatNumber(Math.round(kpis.volumeKg))}{' '}
            <span className="text-xs font-normal text-zinc-400">kg</span>
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.strength.prev')}:{' '}
            {kpis.prevVolumeKg != null ? `${formatNumber(Math.round(kpis.prevVolumeKg))} kg` : '—'}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800 p-3 space-y-1 tabular-nums">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="linked_telemetry">{t('preset.strength.linkedTelemetry')}</TermTooltip>
          </div>
          <div className="text-xl font-bold text-zinc-100">
            {kpis.avgHrBpm ?? '—'}{' '}
            <span className="text-xs font-normal text-zinc-400">bpm</span>
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('preset.strength.avgKcalSession', { val: kpis.avgCaloriesKcal ?? '—' })}
          </div>
        </div>
      </div>

      {/* Activity breakdown chips */}
      {activities.length > 0 && (
        <div className="flex flex-wrap gap-2">
          {activities.map((a) => (
            <div
              key={a.kind}
              className="rounded-xl bg-zinc-950/70 border border-zinc-800 px-3 py-2 text-xs tabular-nums flex items-center gap-2"
            >
              <span className="font-semibold text-zinc-200">{t(`heatmap.activity.${a.kind}`)}</span>
              <span className="text-zinc-400">
                {a.sessionsCount} {t('preset.strength.sesShort')} · {a.totalMinutes} min
                {a.totalDistanceKm != null && a.totalDistanceKm > 0
                  ? ` · ${a.totalDistanceKm} km`
                  : ''}
                {a.totalElevationGainMeters != null && a.totalElevationGainMeters > 0
                  ? ` · +${a.totalElevationGainMeters}m`
                  : ''}
              </span>
              {a.gpsSessionsCount != null && a.gpsSessionsCount > 0 && (
                <span className="text-teal-300">{a.gpsSessionsCount} GPS</span>
              )}
              {a.avgHrBpm != null && <span className="text-rose-300">{a.avgHrBpm} bpm</span>}
              {a.totalCaloriesKcal != null &&
                a.kind !== 'strength' &&
                a.kind !== 'indoor_climbing' && (
                  <span className="text-amber-300">{a.totalCaloriesKcal} kcal</span>
                )}
            </div>
          ))}
        </div>
      )}

      {/* Climbing summary */}
      {climbing &&
        (climbing.totalRoutes > 0 ||
          climbing.sessionsCount > 0 ||
          climbing.monthly.some((m) => m.sessions > 0) ||
          climbing.interference.length > 0) && <ClimbingAnalyticsCard data={climbing} />}

      {/* Cardio & GPS routes summary */}
      {cardio &&
        (cardio.sessionsCount > 0 || cardio.weekly.some((w) => w.sessions > 0)) && (
          <CardioRoutesAnalyticsCard data={cardio} />
        )}

      {/* Muscle groups volume comparison */}
      <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-3">
        <div>
          <h4 className="text-xs font-semibold text-zinc-200">
            <TermTooltip termId="effective_sets">{t('preset.strength.effectiveSets')}</TermTooltip>{' '}
            {t('preset.strength.mgTitleSuffix')}
          </h4>
        </div>

        {localizedMuscleGroups.length === 0 ? (
          <p className="text-xs text-zinc-500 py-3">{t('preset.strength.mgEmpty')}</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-4 items-center">
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={localizedMuscleGroups} layout="vertical" margin={{ left: 12, right: 12 }}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis type="number" tick={{ fill: '#a1a1aa', fontSize: 10 }} />
                  <YAxis
                    type="category"
                    dataKey="label"
                    tick={{ fill: '#d4d4d8', fontSize: 11 }}
                    width={68}
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#09090b',
                      borderColor: '#27272a',
                      borderRadius: '0.75rem',
                      fontSize: '11px',
                    }}
                  />
                  <Bar
                    dataKey="currentSets"
                    name={t('preset.strength.seriesCurrent')}
                    fill="#10b981"
                    radius={[0, 4, 4, 0]}
                  />
                  <Bar
                    dataKey="avg4wSets"
                    name={t('preset.strength.seriesAvg4w')}
                    fill="#71717a"
                    radius={[0, 4, 4, 0]}
                  />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="space-y-1.5">
              {localizedMuscleGroups.map((mg) => (
                <div
                  key={mg.muscleGroup}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-zinc-900/70 px-3 py-1.5 text-xs tabular-nums"
                >
                  <span className="font-medium text-zinc-200">{mg.label}</span>
                  <div className="flex items-center gap-2 text-[11px]">
                    <span className="font-semibold text-zinc-100">
                      {mg.currentSets} {t('preset.strength.setsWord')}
                      {mg.indirectSets != null && mg.indirectSets > 0 && (
                        <span className="ml-1 font-normal text-zinc-500">
                          ({mg.directSets ?? 0}d + {mg.indirectSets}i)
                        </span>
                      )}
                    </span>
                    <span className="text-zinc-500">
                      {t('preset.strength.prevShort')} {mg.previousSets}
                    </span>
                    <span
                      className={`px-1.5 py-0.5 rounded font-mono ${
                        mg.deltaSets > 0
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : mg.deltaSets < 0
                            ? 'bg-amber-500/15 text-amber-300'
                            : 'bg-zinc-800 text-zinc-400'
                      }`}
                    >
                      {mg.deltaSets > 0 ? `+${mg.deltaSets}` : mg.deltaSets}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Subgroup Coverage (28d + Climbing) & Routine Optimizer */}
      {subgroupAudit && (
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3.5 space-y-3.5">
          <div className="flex flex-wrap items-start justify-between gap-2.5">
            <div>
              <h4 className="text-xs font-semibold text-zinc-100">
                {t('preset.strength.sgTitle')}
              </h4>
              <p className="text-[11px] text-zinc-500 mt-0.5">
                {t('preset.strength.sgSubtitlePrefix', { total: subgroupAudit.totalSubgroups })}{' '}
                <TermTooltip termId="climbing_antagonists">
                  {t('preset.strength.sgAntagonistsTerm')}
                </TermTooltip>
                )
              </p>
            </div>

            <div className="flex items-center gap-1 rounded-xl bg-zinc-900/80 border border-zinc-800 p-1">
              {(
                [
                  {
                    id: 'gaps',
                    label: t('preset.strength.tabGaps', {
                      count: subgroupAudit.totalSubgroups - subgroupCounts.covered,
                    }),
                  },
                  { id: 'antagonists', label: t('preset.strength.tabAntagonists') },
                  {
                    id: 'all',
                    label: t('preset.strength.tabAll', { count: subgroupAudit.totalSubgroups }),
                  },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setSubgroupFilter(tab.id)}
                  className={`px-2.5 py-1 rounded-lg text-[11px] cursor-pointer transition-colors ${
                    subgroupFilter === tab.id
                      ? 'bg-violet-500/20 text-violet-200 border border-violet-500/40 font-medium'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 tabular-nums">
            <div className="rounded-lg bg-zinc-900/75 border border-zinc-800/80 px-3 py-2">
              <div className="text-[10px] text-zinc-400">
                {t('preset.strength.coveredAtMev')} <TermTooltip termId="mev_mrv">MEV</TermTooltip>
              </div>
              <div className="text-base font-bold text-emerald-300">
                {subgroupCounts.covered} / {subgroupAudit.totalSubgroups}
              </div>
            </div>
            <div className="rounded-lg bg-zinc-900/75 border border-zinc-800/80 px-3 py-2">
              <div className="text-[10px] text-zinc-400">{t('preset.strength.lowOrIndirect')}</div>
              <div className="text-base font-bold text-amber-300">{subgroupCounts.lowOrIndirect}</div>
            </div>
            <div className="rounded-lg bg-zinc-900/75 border border-zinc-800/80 px-3 py-2">
              <div className="text-[10px] text-zinc-400">{t('preset.strength.noDirectWork')}</div>
              <div className="text-base font-bold text-rose-300">{subgroupCounts.untrained}</div>
            </div>
            <div className="rounded-lg bg-zinc-900/75 border border-zinc-800/80 px-3 py-2">
              <div className="text-[10px] text-zinc-400">{t('preset.strength.climbing28d')}</div>
              <div className="text-base font-bold text-sky-300">
                {subgroupAudit.climbingSessions28d} {t('preset.strength.sesShort')}
              </div>
            </div>
          </div>

          {filteredSubgroups.length === 0 ? (
            <p className="text-xs text-emerald-300/90 py-2">{t('preset.strength.sgEmpty')}</p>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-2">
              {filteredSubgroups.map((sg) => {
                const statusMeta = SUBGROUP_STATUS_META[sg.status];
                const visual = MUSCLE_GROUP_VISUALS[sg.parentGroup];
                return (
                  <div
                    key={sg.subgroup}
                    className={`rounded-xl bg-zinc-900/65 border border-zinc-800/80 border-l-2 ${visual.borderLeftCls} p-2.5 space-y-1.5`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <MuscleBadge muscleGroup={sg.parentGroup} />
                          {sg.isPriorityAntagonist && (
                            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.2 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[10px]">
                              <Mountain className="w-2.5 h-2.5" />
                              <span>{t('preset.strength.antagShort')}</span>
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-semibold text-zinc-100 leading-snug">
                          {getMuscleSubgroupLabel(sg.subgroup, locale)}
                        </p>
                      </div>
                      <span
                        className={`px-1.5 py-0.5 rounded-full border text-[10px] font-medium shrink-0 ${statusMeta.cls}`}
                      >
                        {t(statusMeta.labelKey)}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                      <span className="text-zinc-300">
                        <strong>{sg.executedEffectiveWeeklySets}</strong> / {sg.mevWeeklySets}{' '}
                        {t('preset.strength.setsPerWeekShort')}
                      </span>
                      <span className="text-[10px] text-zinc-500">
                        {sg.executedDirectWeeklySets}d + {sg.executedIndirectWeeklySets}i
                        {sg.climbingImplicitWeeklySets > 0
                          ? ` + ${sg.climbingImplicitWeeklySets} ${t('preset.strength.climbShort')}`
                          : ''}
                      </span>
                    </div>
                    <p className="text-[10px] text-zinc-400 leading-relaxed">{sg.diagnosticNote}</p>
                  </div>
                );
              })}
            </div>
          )}

          <div className="pt-2 border-t border-zinc-800/80 space-y-2.5">
            <h5 className="text-xs font-semibold text-zinc-200">
              {t('preset.strength.patchesTitle')}
            </h5>
            <RoutinePatchCards patches={subgroupAudit.patches} accent="violet" />
          </div>
        </div>
      )}

      {/* Exercise trends & plateaus */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h4 className="text-xs font-semibold text-zinc-300">
            {t('preset.strength.trendsTitle')}
          </h4>
          {deloadWeeks.length > 0 && (
            <span className="text-[11px] text-amber-300">
              <TermTooltip termId="deload">{t('preset.strength.deloadsDetected')}</TermTooltip>:{' '}
              {deloadWeeks.map((d) => formatDateIso(d.weekStartIso)).join(', ')}
            </span>
          )}
        </div>

        {exerciseTrends.length === 0 ? (
          <p className="text-xs text-zinc-500">{t('preset.strength.trendsEmpty')}</p>
        ) : (
          <div className="grid md:grid-cols-2 gap-2.5">
            {exerciseTrends.map((ex) => {
              const badge = TREND_BADGES[ex.trend];
              const trendLabel = getTrendLabelText(ex.trend, locale);
              return (
                <div
                  key={ex.key}
                  className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 flex items-center justify-between gap-3"
                >
                  <div className="min-w-0 space-y-1 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs font-semibold text-zinc-100 truncate">{ex.name}</span>
                      <span
                        className={`px-1.5 py-0.5 rounded-full text-[10px] font-medium border ${badge.cls}`}
                      >
                        {ex.trend === 'estancado' ? (
                          <TermTooltip termId="plateau">{trendLabel}</TermTooltip>
                        ) : (
                          trendLabel
                        )}
                      </span>
                      {ex.trend === 'retroceso' && ex.regressionReason === 'molestia' && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-rose-500/10 text-rose-200 border border-rose-500/25">
                          {t('preset.strength.withDiscomfort')}
                        </span>
                      )}
                      {ex.prCount > 0 && (
                        <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-emerald-500/20 text-emerald-300">
                          {ex.prCount} <TermTooltip termId="pr">PR</TermTooltip>
                        </span>
                      )}
                    </div>
                    <div className="text-[11px] text-zinc-400 tabular-nums">
                      {ex.startValue ?? '—'} → <strong className="text-zinc-200">{ex.latestValue ?? '—'}</strong>{' '}
                      <span
                        title={
                          ex.loadMode === 'weight'
                            ? t('preset.strength.e1rmRirTitle')
                            : undefined
                        }
                      >
                        <AnnotatedText text={ex.unitLabel} />
                      </span>
                      {ex.deltaPct !== null && (
                        <span className="ml-1 font-mono">
                          ({ex.deltaPct > 0 ? `+${ex.deltaPct}` : ex.deltaPct}%)
                        </span>
                      )}
                      <span className="text-zinc-500">
                        {' '}
                        · {ex.sessionsCount} {t('preset.strength.sesShort')}
                      </span>
                    </div>
                  </div>

                  {ex.history.length >= 2 && (
                    <div className="w-24 h-12 shrink-0">
                      <ResponsiveContainer width="100%" height="100%">
                        <LineChart data={ex.history}>
                          <YAxis domain={['auto', 'auto']} hide />
                          <Line
                            type="monotone"
                            dataKey="value"
                            stroke={badge.stroke}
                            strokeWidth={2}
                            dot={{ r: 2 }}
                            isAnimationActive={false}
                          />
                        </LineChart>
                      </ResponsiveContainer>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
