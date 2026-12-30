import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Minus, Moon, Pencil, Plus, X } from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HealthTelemetryDTO, SettingsDTO } from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { formatSleepMinutes } from '../../lib/fitness-constants.js';
import { formatDateIso } from '../../lib/format.js';
import {
  SLEEP_GOAL_MAX_MINUTES,
  SLEEP_GOAL_MIN_MINUTES,
  SLEEP_GOAL_PRESET_HOURS,
  formatSleepGoalHoursInput,
  parseSleepGoalHoursToMinutes,
  stepSleepGoalMinutes,
} from '../../lib/sleep-goal.js';
import { TermTooltip } from '../TermTooltip.js';
import { useToast } from '../Toast.js';
import { useI18n } from '../../i18n/index.js';

type SleepTab = 'architecture' | 'circadian' | 'biosensors';

function formatShiftedHourTick(val: number): string {
  const totalMin = Math.round(val * 60);
  const wrapped = ((totalMin % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function SleepArchitectureAndCircadianPanel({
  telemetry,
}: {
  telemetry: HealthTelemetryDTO;
}) {
  const toast = useToast();
  const { t } = useI18n();
  const qc = useQueryClient();
  const [tab, setTab] = useState<SleepTab>('architecture');
  const { circadianSummary: cs, series, goals } = telemetry;
  const goalHours = Math.round((goals.sleepMinutes / 60) * 10) / 10;

  const [editingGoal, setEditingGoal] = useState(false);
  const [goalHoursInput, setGoalHoursInput] = useState(() =>
    formatSleepGoalHoursInput(goals.sleepMinutes)
  );

  useEffect(() => {
    if (!editingGoal) {
      setGoalHoursInput(formatSleepGoalHoursInput(goals.sleepMinutes));
    }
  }, [goals.sleepMinutes, editingGoal]);

  const parsedMinutes = parseSleepGoalHoursToMinutes(goalHoursInput);
  const baseStepMinutes = parsedMinutes ?? goals.sleepMinutes;

  const saveSleepGoalMut = useMutation({
    mutationFn: () => {
      const nextMinutes = parseSleepGoalHoursToMinutes(goalHoursInput);
      if (nextMinutes === null) {
        throw new Error(t('sleep.goalSaveErr'));
      }
      return apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({ coachGoalSleepMinutes: nextMinutes }),
      });
    },
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-status'] });
      setEditingGoal(false);
      toast.success(
        t('sleep.goalToastOk', { dur: formatSleepMinutes(updated.coachGoalSleepMinutes) })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('sleep.goalToastErr'));
    },
  });

  const handleToggleGoalEditor = () => {
    if (!editingGoal) {
      setGoalHoursInput(formatSleepGoalHoursInput(goals.sleepMinutes));
    }
    setEditingGoal((prev) => !prev);
  };

  const handleSubmitGoal = (e: FormEvent) => {
    e.preventDefault();
    if (parsedMinutes === null || saveSleepGoalMut.isPending) return;
    saveSleepGoalMut.mutate();
  };

  const hasSleepData = series.some((s) => s.sleepHours !== null);
  const hasCircadianData = series.some((s) => s.sleepSpanHours !== null);
  const hasBiosensors = series.some(
    (s) =>
      s.spo2AvgPct !== null ||
      s.respiratoryRateBrpm !== null ||
      s.skinTempDeviationC !== null
  );

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-zinc-100">
            {t('sleep.title')}
          </h2>
          <p className="text-xs text-zinc-500">
            {t('sleep.subtitlePre')}<TermTooltip termId="social_jetlag">{t('sleep.subtitleJetlag')}</TermTooltip>{t('sleep.subtitlePost')}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            aria-expanded={editingGoal}
            aria-label={t('sleep.goalBtnAria')}
            onClick={handleToggleGoalEditor}
            className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs transition-colors cursor-pointer ${
              editingGoal
                ? 'bg-sky-500/20 text-sky-200 border-sky-500/40 font-medium'
                : 'bg-zinc-950 border-zinc-800 text-zinc-300 hover:text-zinc-100 hover:border-zinc-700'
            }`}
          >
            <Moon className="w-3.5 h-3.5 text-sky-400" />
            <span className="tabular-nums">{t('sleep.goalBadge', { dur: formatSleepMinutes(goals.sleepMinutes) })}</span>
            <Pencil className="w-3 h-3 text-zinc-400" />
          </button>

          <div className="flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setTab('architecture')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                tab === 'architecture'
                  ? 'bg-violet-500/20 text-violet-300 border border-violet-500/30 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {t('sleep.tabArch')}
            </button>
            <button
              type="button"
              onClick={() => setTab('circadian')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                tab === 'circadian'
                  ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {t('sleep.tabCirc')}
            </button>
            <button
              type="button"
              onClick={() => setTab('biosensors')}
              className={`px-2.5 py-1 rounded-lg cursor-pointer ${
                tab === 'biosensors'
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 font-medium'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              {t('sleep.tabBio')}
            </button>
          </div>
        </div>
      </div>

      {editingGoal && (
        <form
          onSubmit={handleSubmitGoal}
          className="rounded-xl bg-zinc-950/90 border border-sky-500/30 p-3.5 space-y-3"
        >
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="sleep-goal-hours-input" className="text-xs font-semibold text-zinc-200">
              {t('sleep.goalLabel')}
            </label>
            <button
              type="button"
              aria-label={t('sleep.goalCloseAria')}
              onClick={() => setEditingGoal(false)}
              className="p-1 rounded-lg text-zinc-400 hover:text-zinc-200 hover:bg-zinc-900 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SLEEP_GOAL_PRESET_HOURS.map((preset) => {
              const presetMinutes = Math.round(preset * 60);
              const isSelected = parsedMinutes === presetMinutes;
              return (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setGoalHoursInput(String(preset))}
                  className={`px-2.5 py-1 rounded-lg border text-xs tabular-nums transition-colors cursor-pointer ${
                    isSelected
                      ? 'bg-sky-500/20 text-sky-200 border-sky-500/40 font-medium'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300 hover:border-zinc-700 hover:text-zinc-100'
                  }`}
                >
                  {preset}h
                </button>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                aria-label={t('sleep.goalSubAria')}
                disabled={baseStepMinutes <= SLEEP_GOAL_MIN_MINUTES}
                onClick={() =>
                  setGoalHoursInput(
                    formatSleepGoalHoursInput(stepSleepGoalMinutes(baseStepMinutes, -15))
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 disabled:opacity-40 text-xs text-zinc-200 tabular-nums cursor-pointer"
              >
                <Minus className="w-3 h-3" />
                <span>15m</span>
              </button>

              <div className="relative flex items-center">
                <input
                  id="sleep-goal-hours-input"
                  type="text"
                  inputMode="decimal"
                  value={goalHoursInput}
                  onChange={(e) => setGoalHoursInput(e.target.value)}
                  placeholder="7.5"
                  className="w-24 px-3 py-1.5 pr-7 rounded-xl bg-zinc-900 border border-zinc-800 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-sky-500/60"
                />
                <span className="absolute right-2.5 text-[11px] text-zinc-500 pointer-events-none">
                  h
                </span>
              </div>

              <button
                type="button"
                aria-label={t('sleep.goalAddAria')}
                disabled={baseStepMinutes >= SLEEP_GOAL_MAX_MINUTES}
                onClick={() =>
                  setGoalHoursInput(
                    formatSleepGoalHoursInput(stepSleepGoalMinutes(baseStepMinutes, 15))
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 border border-zinc-800 hover:border-zinc-700 disabled:opacity-40 text-xs text-zinc-200 tabular-nums cursor-pointer"
              >
                <Plus className="w-3 h-3" />
                <span>15m</span>
              </button>

              <span className="text-xs tabular-nums ml-1">
                {parsedMinutes !== null ? (
                  <span className="text-sky-300 font-medium">{formatSleepMinutes(parsedMinutes)}</span>
                ) : (
                  <span className="text-rose-400">{t('sleep.goalRangeErr')}</span>
                )}
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setEditingGoal(false)}
                className="px-3 py-1.5 rounded-xl border border-zinc-800 hover:bg-zinc-900 text-xs text-zinc-300 cursor-pointer"
              >
                {t('workout.cancel')}
              </button>
              <button
                type="submit"
                disabled={saveSleepGoalMut.isPending || parsedMinutes === null}
                className="px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 disabled:cursor-not-allowed text-zinc-950 font-semibold text-xs cursor-pointer"
              >
                {saveSleepGoalMut.isPending ? t('workout.saving') : t('workout.save')}
              </button>
            </div>
          </div>
        </form>
      )}

      {/* 4 Circadian KPIs */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 tabular-nums">
        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">{t('sleep.avgCard')}</div>
          <div className="text-lg font-bold text-zinc-100">
            {formatSleepMinutes(cs.avgSleepMinutes)}
          </div>
          <div className="text-[10px] text-zinc-500">
            <TermTooltip termId="sleep_efficiency">{t('sleep.effLabel')}</TermTooltip>:{' '}
            {cs.avgEfficiencyPct !== null ? `${cs.avgEfficiencyPct}%` : '—'} · {t('sleep.goalBadge', { dur: `${goalHours}h` })}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="sleep_debt">{t('sleep.debtCard')}</TermTooltip>
          </div>
          <div
            className={`text-lg font-bold ${
              (cs.sleepDebt7dMinutes ?? 0) >= 300
                ? 'text-rose-400'
                : (cs.sleepDebt7dMinutes ?? 0) >= 180
                  ? 'text-amber-300'
                  : 'text-emerald-300'
            }`}
          >
            {cs.sleepDebt7dMinutes !== null ? formatSleepMinutes(cs.sleepDebt7dMinutes) : '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('sleep.debtSub', { dur: formatSleepMinutes(goals.sleepMinutes) })}
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">{t('sleep.distCard')}</div>
          <div className="text-sm font-semibold text-zinc-100">
            <TermTooltip termId="sleep_deep">{t('sleep.deepShort')}</TermTooltip> {cs.deepPct ?? '—'}% ·{' '}
            <TermTooltip termId="sleep_rem">REM</TermTooltip> {cs.remPct ?? '—'}%
          </div>
          <div className="text-[10px] text-zinc-500">
            {t('sleep.lightLabel')} {cs.lightPct ?? '—'}% · {t('sleep.awakeLabel')} {cs.awakePct ?? '—'}%
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 space-y-1">
          <div className="text-[11px] text-zinc-400">
            <TermTooltip termId="circadian_regularity">{t('sleep.regCard')}</TermTooltip>
          </div>
          <div className="text-sm font-semibold text-zinc-100">
            {cs.avgBedtimeHHMM ?? '—'} → {cs.avgWaketimeHHMM ?? '—'}
          </div>
          <div className="text-[10px] text-zinc-500">
            Score {cs.regularityScore ?? '—'}/100 · σ ±{cs.bedtimeStdMinutes ?? '—'}m ·{' '}
            <TermTooltip termId="social_jetlag">{t('sleep.weekendShort')}</TermTooltip>{' '}
            {cs.socialJetlagMinutes !== null
              ? `${cs.socialJetlagMinutes > 0 ? `+${cs.socialJetlagMinutes}` : cs.socialJetlagMinutes}m`
              : '—'}
          </div>
        </div>
      </div>

      {/* Selected Tab Chart */}
      {tab === 'architecture' && (
        <div className="h-64 w-full">
          {!hasSleepData ? (
            <div className="h-full flex items-center justify-center text-xs text-zinc-500">
              {t('sleep.emptyArch')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey="dateIso"
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                  minTickGap={22}
                />
                <YAxis
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  unit="h"
                  width={36}
                />
                <Tooltip
                  labelFormatter={(v) => formatDateIso(String(v))}
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: '#27272a',
                    borderRadius: '0.75rem',
                    fontSize: '11px',
                  }}
                />
                <ReferenceLine y={goalHours} stroke="#38bdf8" strokeDasharray="4 4" />
                <Bar dataKey="deepHours" stackId="sleep" name={t('sleep.seriesDeep')} fill="#6366f1" />
                <Bar dataKey="remHours" stackId="sleep" name={t('sleep.seriesRem')} fill="#a855f7" />
                <Bar dataKey="lightHours" stackId="sleep" name={t('sleep.seriesLight')} fill="#38bdf8" fillOpacity={0.7} />
                <Bar
                  dataKey="awakeHours"
                  stackId="sleep"
                  name={t('sleep.seriesAwake')}
                  fill="#f59e0b"
                  fillOpacity={0.75}
                  radius={[3, 3, 0, 0]}
                />
                <Line
                  type="monotone"
                  dataKey="sleepHours"
                  name={t('sleep.seriesTotal')}
                  stroke="#e4e4e7"
                  strokeWidth={1.5}
                  dot={false}
                  connectNulls
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      )}

      {tab === 'circadian' && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" />
              <span>{t('sleep.weekdays')}</span>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-violet-500" />
              <span>{t('sleep.weekends')}</span>
            </span>
          </div>
          <div className="h-64 w-full">
            {!hasCircadianData ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-500">
                {t('sleep.emptyCirc')}
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={series}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                  <XAxis
                    dataKey="dateIso"
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                    minTickGap={22}
                  />
                  <YAxis
                    domain={[21, 34]}
                    reversed
                    tick={{ fill: '#71717a', fontSize: 10 }}
                    tickFormatter={formatShiftedHourTick}
                    width={44}
                  />
                  <Tooltip
                    labelFormatter={(v) => formatDateIso(String(v))}
                    formatter={(_value, _name, item) => {
                      const pt = item?.payload as {
                        bedtimeHHMM?: string | null;
                        waketimeHHMM?: string | null;
                        sleepHours?: number | null;
                      };
                      if (!pt?.bedtimeHHMM || !pt?.waketimeHHMM) return [t('sleep.noSchedule'), t('sleep.circWindow')];
                      return [
                        `${pt.bedtimeHHMM} → ${pt.waketimeHHMM} (${pt.sleepHours ?? '—'} h)`,
                        t('sleep.circWindow'),
                      ];
                    }}
                    contentStyle={{
                      backgroundColor: '#09090b',
                      borderColor: '#27272a',
                      borderRadius: '0.75rem',
                      fontSize: '11px',
                    }}
                  />
                  <ReferenceLine y={24} stroke="#52525b" strokeDasharray="3 3" />
                  <Bar dataKey="sleepSpanHours" name={t('sleep.circWindow')} fill="#38bdf8" radius={[4, 4, 4, 4]}>
                    {series.map((entry) => (
                      <Cell
                        key={entry.dateIso}
                        fill={entry.isWeekend ? '#a855f7' : '#0ea5e9'}
                        fillOpacity={0.85}
                      />
                    ))}
                  </Bar>
                </ComposedChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      )}

      {tab === 'biosensors' && (
        <div className="h-64 w-full">
          {!hasBiosensors ? (
            <div className="h-full flex items-center justify-center text-xs text-zinc-500">
              {t('sleep.emptyBio')}
            </div>
          ) : (
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={series}>
                <CartesianGrid strokeDasharray="3 3" stroke="#27272a" />
                <XAxis
                  dataKey="dateIso"
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  tickFormatter={(v: string) => formatDateIso(v).slice(0, 5)}
                  minTickGap={22}
                />
                <YAxis
                  yAxisId="resp"
                  domain={['auto', 'auto']}
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  width={40}
                />
                <YAxis
                  yAxisId="temp"
                  orientation="right"
                  domain={[-1.5, 1.5]}
                  tick={{ fill: '#71717a', fontSize: 10 }}
                  unit="°"
                  width={38}
                />
                <Tooltip
                  labelFormatter={(v) => formatDateIso(String(v))}
                  contentStyle={{
                    backgroundColor: '#09090b',
                    borderColor: '#27272a',
                    borderRadius: '0.75rem',
                    fontSize: '11px',
                  }}
                />
                <ReferenceLine yAxisId="temp" y={0.5} stroke="#f43f5e" strokeDasharray="4 4" />
                <ReferenceLine yAxisId="temp" y={0} stroke="#3f3f46" />
                <Line
                  yAxisId="resp"
                  type="monotone"
                  dataKey="respiratoryRateBrpm"
                  name={t('sleep.seriesResp')}
                  stroke="#38bdf8"
                  strokeWidth={2}
                  connectNulls
                  dot={{ r: 2 }}
                />
                <Line
                  yAxisId="resp"
                  type="monotone"
                  dataKey="spo2AvgPct"
                  name="SpO₂ (%)"
                  stroke="#10b981"
                  strokeWidth={1.75}
                  connectNulls
                  dot={{ r: 2 }}
                />
                <Line
                  yAxisId="temp"
                  type="monotone"
                  dataKey="skinTempDeviationC"
                  name={t('sleep.seriesTemp')}
                  stroke="#f59e0b"
                  strokeWidth={2}
                  connectNulls
                  dot={{ r: 2.5 }}
                />
              </ComposedChart>
            </ResponsiveContainer>
          )}
        </div>
      )}
    </section>
  );
}
