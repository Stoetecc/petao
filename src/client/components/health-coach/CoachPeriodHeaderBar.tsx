import {
  ChevronLeft,
  ChevronRight,
  Cpu,
  FlaskConical,
  Loader2,
  RefreshCw,
  Sparkles,
} from 'lucide-react';
import type {
  CoachAnalyticsResponseDTO,
  CoachPeriod,
  CoachPresetId,
  CoachRunSummaryDTO,
  CoachStatusDTO,
} from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { CoachPeriodStrip } from './CoachPeriodStrip.js';
import { CoachTemporalContextBar } from './CoachTemporalContextBar.js';
import { formatPeriodRangeHeaderEs } from './period-utils.js';

interface CoachPeriodHeaderBarProps {
  period: CoachPeriod;
  activePreset: CoachPresetId;
  anchorDate: string;
  monthStart: string;
  weekStart: string;
  rangeStart: string;
  statusData: CoachStatusDTO | undefined;
  activeRun: CoachRunSummaryDTO | null;
  overviewRuns: CoachRunSummaryDTO[];
  monthAnalytics: CoachAnalyticsResponseDTO | undefined;
  weekAnalytics: CoachAnalyticsResponseDTO | undefined;
  dayAnalytics: CoachAnalyticsResponseDTO | undefined;
  monthCalendarOpen: boolean;
  coachDiagnosticsMode: boolean;
  showAdvancedGen: boolean;
  overrideModel: string;
  overrideServer: '' | 'primary' | 'alt';
  isGenerating: boolean;
  isRunsPlaceholderData: boolean;
  onStepPeriod: (delta: -1 | 1) => void;
  onJumpLatest: () => void;
  onSelectPeriod: (next: CoachPeriod) => void;
  onToggleMonthCalendar: () => void;
  onSelectDay: (dateIso: string) => void;
  onSelectWeek: (weekMondayIso: string) => void;
  onGenerate: (force: boolean, custom: boolean) => void;
  onToggleAdvancedGen: () => void;
  onChangeOverrideModel: (model: string) => void;
  onChangeOverrideServer: (server: '' | 'primary' | 'alt') => void;
  onSelectRunId: (id: number) => void;
}

export function CoachPeriodHeaderBar({
  period,
  activePreset,
  anchorDate,
  monthStart,
  weekStart,
  rangeStart,
  statusData,
  activeRun,
  overviewRuns,
  monthAnalytics,
  weekAnalytics,
  dayAnalytics,
  monthCalendarOpen,
  coachDiagnosticsMode,
  showAdvancedGen,
  overrideModel,
  overrideServer,
  isGenerating,
  isRunsPlaceholderData,
  onStepPeriod,
  onJumpLatest,
  onSelectPeriod,
  onToggleMonthCalendar,
  onSelectDay,
  onSelectWeek,
  onGenerate,
  onToggleAdvancedGen,
  onChangeOverrideModel,
  onChangeOverrideServer,
  onSelectRunId,
}: CoachPeriodHeaderBarProps) {
  const { t, locale } = useI18n();

  return (
      <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onStepPeriod(-1)}
              className="p-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-300 cursor-pointer"
              title={t('coach.header.prevPeriod')}
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <span
              className="text-xs font-medium text-zinc-200 min-w-[130px] text-center"
              title={rangeStart}
            >
              {formatPeriodRangeHeaderEs(period, rangeStart, locale)}
            </span>
            <button
              type="button"
              onClick={() => onStepPeriod(1)}
              className="p-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-300 cursor-pointer"
              title={t('coach.header.nextPeriod')}
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => onJumpLatest()}
              className="px-2.5 py-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-[11px] text-zinc-400 hover:text-zinc-200 cursor-pointer"
            >
              {t('coach.header.latest')}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] border ${
                statusData?.reachable
                  ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                  : 'bg-zinc-950 border-zinc-800 text-zinc-400'
              }`}
              title={statusData?.error ?? statusData?.baseUrl}
            >
              <Cpu className="w-3 h-3" />
              <span>
                {statusData?.reachable
                  ? `LM Studio${statusData.activeServer === 'alt' ? ' · Alt' : ''} (${statusData.models.length})`
                  : t('coach.panel.llmOffline')}
              </span>
              {(statusData?.pending ?? 0) > 0 && (
                <span className="text-amber-300">
                  · {t('coach.header.pendingShort', { count: statusData!.pending })}
                </span>
              )}
            </span>

            {activeRun &&
              activeRun.status === 'done' &&
              (activeRun.locale ?? 'es') !== locale && (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    if (isRunsPlaceholderData) return;
                    onGenerate(true, false);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-zinc-900 hover:bg-zinc-800 disabled:opacity-50 border border-zinc-700 text-zinc-200 font-medium text-[11px] cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  <span>{locale === 'en' ? t('coach.regen.toEn') : t('coach.regen.toEs')}</span>
                </button>
              )}

            <button
              type="button"
              disabled={isGenerating}
              onClick={() => {
                if (isRunsPlaceholderData) return;
                onGenerate(Boolean(activeRun), false);
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {isGenerating ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{activeRun ? t('coach.panel.regenerate') : t('coach.panel.generate')}</span>
            </button>

            {coachDiagnosticsMode && (
              <button
                type="button"
                onClick={() => onToggleAdvancedGen()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
                title={t('coach.header.testTitle')}
              >
                <FlaskConical className="w-3.5 h-3.5 text-violet-400" />
                <span>{t('coach.header.test')}</span>
              </button>
            )}
          </div>
        </div>

        {/* Opción B: Miga de pan contextual jerárquica (Mes › Semana › Día) */}
        <CoachTemporalContextBar
          period={period}
          anchorDate={anchorDate}
          monthStart={monthStart}
          weekStart={weekStart}
          monthAnalytics={monthAnalytics}
          weekAnalytics={weekAnalytics}
          dayAnalytics={dayAnalytics}
          onSelectPeriod={onSelectPeriod}
        />

        {/* Opción C: Tira / calendario interactivo de profundización */}
        <CoachPeriodStrip
          period={period}
          activePreset={activePreset}
          anchorDate={anchorDate}
          monthStart={monthStart}
          weekStart={weekStart}
          weekAnalytics={weekAnalytics}
          monthAnalytics={monthAnalytics}
          monthCalendarOpen={monthCalendarOpen}
          onToggleMonthCalendar={onToggleMonthCalendar}
          onSelectDay={onSelectDay}
          onSelectWeek={onSelectWeek}
        />

        {/* Optional model/server test bar */}
        {showAdvancedGen && (
          <div className="pt-3 border-t border-zinc-800/80 flex flex-wrap items-end gap-3">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-violet-500/10 border border-violet-500/25 text-[11px] text-violet-200">
              <Sparkles className="w-3.5 h-3.5 text-violet-400" />
              <span>{t('coach.header.agentBadge')}</span>
            </div>
            <div className="min-w-[200px] flex-1">
              <label className="block text-[11px] text-zinc-400 mb-1">
                {t('coach.header.modelOptional')}
              </label>
              <input
                type="text"
                list="coach-available-models"
                value={overrideModel}
                onChange={(e) => onChangeOverrideModel(e.target.value)}
                placeholder={t('coach.header.modelPlaceholder')}
                className="w-full px-2.5 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
              />
              <datalist id="coach-available-models">
                {(statusData?.models ?? []).map((m) => (
                  <option key={m} value={m} />
                ))}
              </datalist>
            </div>
            {statusData?.altBaseUrl && (
              <div>
                <label className="block text-[11px] text-zinc-400 mb-1">
                  {t('coach.header.server')}
                </label>
                <select
                  value={overrideServer}
                  onChange={(e) => onChangeOverrideServer(e.target.value as '' | 'primary' | 'alt')}
                  className="px-2.5 py-1.5 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
                >
                  <option value="">
                    {t('coach.header.serverActive', {
                      server:
                        statusData.activeServer === 'alt'
                          ? t('coach.header.serverAlt')
                          : t('coach.header.serverPrimary'),
                    })}
                  </option>
                  <option value="primary">{t('coach.header.serverPrimary')}</option>
                  <option value="alt">{t('coach.header.serverAlt')}</option>
                </select>
              </div>
            )}
            <button
              type="button"
              disabled={isGenerating}
              onClick={() => onGenerate(true, true)}
              className="px-3 py-1.5 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('coach.header.runTest')}
            </button>
          </div>
        )}

        {/* Run selector if multiple overview runs exist for the same period */}
        {overviewRuns.length > 1 && (
          <div className="pt-2 border-t border-zinc-800/60 flex flex-wrap items-center gap-1.5 text-[11px]">
            <span className="text-zinc-500 mr-1">
              {t('coach.header.runsCount', { count: overviewRuns.length })}
            </span>
            {overviewRuns.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={() => onSelectRunId(r.id)}
                className={`px-2 py-1 rounded-lg border cursor-pointer ${
                  activeRun?.id === r.id
                    ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                    : 'bg-zinc-950/70 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                }`}
              >
                #{r.id} · {r.strategy}
                {r.isPrimary ? ` ${t('coach.header.primaryTag')}` : ''}
              </button>
            ))}
          </div>
        )}
      </div>
  );
}
