import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, Cpu, RefreshCw, Send, Sparkles } from 'lucide-react';
import {
  DEFAULT_LLM_BASE_URL,
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_NTFY_CLICK_URL,
} from '../../../shared/defaults.js';
import type { CoachStatusDTO, SettingsDTO } from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { formatNumber, formatTimeDisplay } from '../../lib/format.js';
import { useI18n } from '../../i18n/index.js';
import { formatSleepMinutes } from '../../lib/fitness-constants.js';
import {
  formatSleepGoalHoursInput,
  parseSleepGoalHoursToMinutes,
} from '../../lib/sleep-goal.js';
import { TimeInput } from '../TimeInput.js';
import { useToast } from '../Toast.js';

export function CoachSettingsSection({ settings }: { settings?: SettingsDTO }) {
  const { locale, timeFormat, t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const [coachEnabled, setCoachEnabled] = useState(false);
  const [coachAutoNightly, setCoachAutoNightly] = useState(false);
  const [coachEveningEnabled, setCoachEveningEnabled] = useState(true);
  const [coachDiagnosticsMode, setCoachDiagnosticsMode] = useState(false);
  const [llmBaseUrl, setLlmBaseUrl] = useState(DEFAULT_LLM_BASE_URL);
  const [llmAltBaseUrl, setLlmAltBaseUrl] = useState('');
  const [llmActiveServer, setLlmActiveServer] = useState<'primary' | 'alt'>('primary');
  const [testedModels, setTestedModels] = useState<string[]>([]);
  const [modelSynth, setModelSynth] = useState('google/gemma-4-12b-qat');
  const [modelEmbedding, setModelEmbedding] = useState('text-embedding-nomic-embed-text-v1.5');
  const [maxToolRounds, setMaxToolRounds] = useState('6');
  const [fallbackTime, setFallbackTime] = useState('11:30');
  const [eveningTime, setEveningTime] = useState('21:00');
  const [goalSleepHours, setGoalSleepHours] = useState('7.5');
  const [goalStepsWeekly, setGoalStepsWeekly] = useState('56000');
  const [goalWeightKg, setGoalWeightKg] = useState('');
  const [ntfyEnabled, setNtfyEnabled] = useState(false);
  const [ntfyBaseUrl, setNtfyBaseUrl] = useState(DEFAULT_NTFY_BASE_URL);
  const [ntfyTopic, setNtfyTopic] = useState('petao-coach');
  const [ntfyToken, setNtfyToken] = useState('');
  const [clearNtfyToken, setClearNtfyToken] = useState(false);
  const [ntfyClickUrl, setNtfyClickUrl] = useState(DEFAULT_NTFY_CLICK_URL);
  const [perimeterReminderEnabled, setPerimeterReminderEnabled] = useState(false);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (!settings || isDirty) return;
    setCoachEnabled(settings.coachEnabled);
    setCoachAutoNightly(settings.coachAutoNightly);
    setCoachEveningEnabled(settings.coachEveningEnabled ?? true);
    setCoachDiagnosticsMode(settings.coachDiagnosticsMode ?? false);
    setLlmBaseUrl(settings.llmBaseUrl);
    setLlmAltBaseUrl(settings.llmAltBaseUrl ?? '');
    setLlmActiveServer(settings.llmActiveServer ?? 'primary');
    setModelSynth(settings.coachModelSynth || 'google/gemma-4-12b-qat');
    setModelEmbedding(settings.coachModelEmbedding || 'text-embedding-nomic-embed-text-v1.5');
    setMaxToolRounds(String(settings.coachMaxToolRounds ?? 6));
    setFallbackTime(settings.coachFallbackTime || '11:30');
    setEveningTime(settings.coachEveningTime || '21:00');
    setGoalSleepHours(formatSleepGoalHoursInput(settings.coachGoalSleepMinutes));
    setGoalStepsWeekly(String(settings.coachGoalStepsWeekly));
    setGoalWeightKg(settings.coachGoalWeightKg != null ? String(settings.coachGoalWeightKg) : '');
    setNtfyEnabled(settings.ntfyEnabled);
    setNtfyBaseUrl(settings.ntfyBaseUrl || DEFAULT_NTFY_BASE_URL);
    setNtfyTopic(settings.ntfyTopic || 'petao-coach');
    setNtfyClickUrl(settings.ntfyClickUrl ?? DEFAULT_NTFY_CLICK_URL);
    setPerimeterReminderEnabled(settings.perimeterReminderEnabled);
    setNtfyToken('');
    setClearNtfyToken(false);
  }, [settings, isDirty]);

  const statusQ = useQuery({
    queryKey: ['health-coach-status'],
    queryFn: () => apiFetch<CoachStatusDTO>('/api/health-coach/status'),
    staleTime: 15_000,
  });

  const testUrlMut = useMutation({
    mutationFn: (url: string) =>
      apiFetch<CoachStatusDTO>(
        `/api/health-coach/status?baseUrl=${encodeURIComponent(url.trim())}`
      ),
    onSuccess: (res) => {
      if (res.reachable) {
        setTestedModels(res.models);
        toast.success(
          t('coachSettings.serverConnected', { url: res.baseUrl, count: res.models.length })
        );
      } else {
        toast.error(
          `${t('coachSettings.serverUnreachable', { url: res.baseUrl })}${res.error ? `: ${res.error}` : ''}`
        );
      }
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coachSettings.serverTestError'));
    },
  });

  const saveMut = useMutation({
    mutationFn: () => {
      const weightNum = goalWeightKg.trim() ? Number(goalWeightKg.replace(',', '.')) : null;
      const parsedSleepMinutes = parseSleepGoalHoursToMinutes(goalSleepHours);
      if (parsedSleepMinutes === null) {
        throw new Error(t('coachSettings.sleepGoalRangeError'));
      }
      const cleanModel = modelSynth.trim() || 'google/gemma-4-12b-qat';
      const cleanEmbed = modelEmbedding.trim() || 'text-embedding-nomic-embed-text-v1.5';
      const roundsNum = Math.min(10, Math.max(2, Math.round(Number(maxToolRounds) || 6)));
      const payload: Record<string, unknown> = {
        coachEnabled,
        coachAutoNightly,
        coachFallbackTime: fallbackTime || '11:30',
        coachEveningEnabled,
        coachDiagnosticsMode,
        coachEveningTime: eveningTime || '21:00',
        ntfyEnabled,
        ntfyBaseUrl: ntfyBaseUrl.trim() || DEFAULT_NTFY_BASE_URL,
        ntfyTopic: ntfyTopic.trim() || 'petao-coach',
        ntfyClickUrl: ntfyClickUrl.trim(),
        perimeterReminderEnabled,
        llmBaseUrl: llmBaseUrl.trim(),
        llmAltBaseUrl: llmAltBaseUrl.trim(),
        llmActiveServer: llmAltBaseUrl.trim() ? llmActiveServer : 'primary',
        coachStrategy: 'investigator-v2',
        coachModelSpecialist: cleanModel,
        coachModelSynth: cleanModel,
        coachModelCritic: cleanModel,
        coachModelEmbedding: cleanEmbed,
        coachMaxToolRounds: roundsNum,
        coachGoalSleepMinutes: parsedSleepMinutes,
        coachGoalStepsWeekly: Number(goalStepsWeekly),
        coachGoalWeightKg: weightNum != null && Number.isFinite(weightNum) ? weightNum : null,
      };
      if (clearNtfyToken) {
        payload.ntfyToken = null;
      } else if (ntfyToken.trim()) {
        payload.ntfyToken = ntfyToken.trim();
      }
      return apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: () => {
      setIsDirty(false);
      setNtfyToken('');
      setClearNtfyToken(false);
      toast.success(t('coachSettings.saved'));
      void qc.invalidateQueries({ queryKey: ['settings'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-status'] });
      void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coachSettings.saveError'));
    },
  });

  const testNtfyMut = useMutation({
    mutationFn: () => {
      const payload: Record<string, unknown> = {
        ntfyBaseUrl: ntfyBaseUrl.trim() || DEFAULT_NTFY_BASE_URL,
        ntfyTopic: ntfyTopic.trim() || 'petao-coach',
        ntfyClickUrl: ntfyClickUrl.trim(),
      };
      if (clearNtfyToken) {
        payload.ntfyToken = null;
      } else if (ntfyToken.trim()) {
        payload.ntfyToken = ntfyToken.trim();
      }
      return apiFetch<{ ok: boolean; baseUrl: string; topic: string }>('/api/settings/ntfy/test', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },
    onSuccess: (res) => {
      toast.success(t('coachSettings.ntfySent', { url: res.baseUrl, topic: res.topic }));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('coachSettings.ntfyError'));
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  const models = [...new Set([...(statusQ.data?.models ?? []), ...testedModels])];

  return (
    <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h3 className="text-sm font-semibold text-zinc-100 flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-violet-400" />
            <span>{t('coachSettings.title')}</span>
          </h3>
          <p className="text-xs text-zinc-400">{t('coachSettings.subtitle')}</p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] border ${
              statusQ.data?.reachable
                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400'
            }`}
          >
            <Cpu className="w-3 h-3" />
            <span>
              {statusQ.data?.reachable
                ? t('coachSettings.connected', { count: models.length })
                : t('coachSettings.disconnected')}
            </span>
          </span>
          <button
            type="button"
            onClick={() => void statusQ.refetch()}
            className="p-1.5 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-zinc-300 cursor-pointer"
            title={t('coachSettings.testLmTitle')}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${statusQ.isFetching ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div className="space-y-2">
          <label className="flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={coachEnabled}
              onChange={(e) => {
                setCoachEnabled(e.target.checked);
                setIsDirty(true);
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-violet-500"
            />
            <span>{t('coachSettings.enableCoach')}</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={coachAutoNightly}
              onChange={(e) => {
                setCoachAutoNightly(e.target.checked);
                setIsDirty(true);
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-violet-500"
            />
            <span>
              {settings?.healthModuleEnabled
                ? t('coachSettings.autoWakeup')
                : t('coachSettings.autoDailyNoHealth')}
            </span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={coachEveningEnabled}
              onChange={(e) => {
                setCoachEveningEnabled(e.target.checked);
                setIsDirty(true);
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-violet-500"
            />
            <span>{t('coachSettings.autoEvening')}</span>
          </label>
          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={coachDiagnosticsMode}
              onChange={(e) => {
                setCoachDiagnosticsMode(e.target.checked);
                setIsDirty(true);
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-violet-500"
            />
            <span>{t('coachSettings.diagnosticsMode')}</span>
          </label>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.primaryServer')}
            </label>
            <div className="flex gap-1.5">
              <input
                type="url"
                value={llmBaseUrl}
                onChange={(e) => {
                  setLlmBaseUrl(e.target.value);
                  setIsDirty(true);
                }}
                placeholder={DEFAULT_LLM_BASE_URL}
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
              />
              <button
                type="button"
                disabled={!llmBaseUrl.trim() || testUrlMut.isPending}
                onClick={() => testUrlMut.mutate(llmBaseUrl)}
                className="px-2.5 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-[11px] text-zinc-300 cursor-pointer shrink-0"
              >
                {t('coachSettings.testBtn')}
              </button>
            </div>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.altServer')}
            </label>
            <div className="flex gap-1.5">
              <input
                type="url"
                value={llmAltBaseUrl}
                onChange={(e) => {
                  setLlmAltBaseUrl(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="http://192.168.1.XX:1234/v1"
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
              />
              <button
                type="button"
                disabled={!llmAltBaseUrl.trim() || testUrlMut.isPending}
                onClick={() => testUrlMut.mutate(llmAltBaseUrl)}
                className="px-2.5 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 disabled:opacity-40 text-[11px] text-zinc-300 cursor-pointer shrink-0"
              >
                {t('coachSettings.testBtn')}
              </button>
            </div>
          </div>
        </div>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.activeServer')}
            </label>
            <select
              value={llmAltBaseUrl.trim() ? llmActiveServer : 'primary'}
              onChange={(e) => {
                setLlmActiveServer(e.target.value as 'primary' | 'alt');
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
            >
              <option value="primary">{t('coachSettings.serverPrimaryOption')}</option>
              <option value="alt" disabled={!llmAltBaseUrl.trim()}>
                {t('coachSettings.serverAltOption', {
                  suffix: llmAltBaseUrl.trim() || t('coachSettings.serverAltUnconfigured'),
                })}
              </option>
            </select>
          </div>

          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.maxToolRounds')}
            </label>
            <input
              type="number"
              min={2}
              max={10}
              value={maxToolRounds}
              onChange={(e) => {
                setMaxToolRounds(e.target.value);
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 tabular-nums"
            />
          </div>
        </div>

        <datalist id="settings-coach-models">
          {models.map((m) => (
            <option key={m} value={m} />
          ))}
        </datalist>

        <div className="grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.modelSynth')}
            </label>
            <input
              type="text"
              list="settings-coach-models"
              value={modelSynth}
              onChange={(e) => {
                setModelSynth(e.target.value);
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.modelEmbedding')}
            </label>
            <input
              type="text"
              list="settings-coach-models"
              value={modelEmbedding}
              onChange={(e) => {
                setModelEmbedding(e.target.value);
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
            />
          </div>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {settings?.healthModuleEnabled
                ? t('coachSettings.fallbackTimeWithHealth')
                : t('coachSettings.fallbackTimeNoHealth')}
            </label>
            <TimeInput
              value={fallbackTime}
              onChange={(next) => {
                setFallbackTime(next);
                setIsDirty(true);
              }}
              ariaLabel={
                settings?.healthModuleEnabled
                  ? t('coachSettings.fallbackTimeWithHealth')
                  : t('coachSettings.fallbackTimeNoHealth')
              }
              className="w-full h-[34px] px-2.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center gap-1 text-xs text-zinc-200 tabular-nums focus-within:border-violet-500/60"
            />
          </div>
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.eveningTime')}
            </label>
            <TimeInput
              disabled={!coachEveningEnabled}
              value={eveningTime}
              onChange={(next) => {
                setEveningTime(next);
                setIsDirty(true);
              }}
              ariaLabel={t('coachSettings.eveningTime')}
              className="w-full h-[34px] px-2.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center gap-1 text-xs text-zinc-200 tabular-nums focus-within:border-violet-500/60"
            />
          </div>
          <div>
            {(() => {
              const parsedSleepPreview = parseSleepGoalHoursToMinutes(goalSleepHours);
              return (
                <label className="block text-xs text-zinc-400 mb-1">
                  {t('coachSettings.sleepGoalLabel')}{' '}
                  <span className="text-[10px] text-zinc-500">
                    {parsedSleepPreview !== null
                      ? `(${formatSleepMinutes(parsedSleepPreview)})`
                      : '(3–14 h)'}
                  </span>
                </label>
              );
            })()}
            <input
              type="text"
              inputMode="decimal"
              aria-label={t('coachSettings.sleepGoalPlaceholder')}
              value={goalSleepHours}
              onChange={(e) => {
                setGoalSleepHours(e.target.value);
                setIsDirty(true);
              }}
              placeholder={t('coachSettings.sleepGoalPlaceholder')}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="coach-goal-steps" className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.stepsGoalLabel')}{' '}
              <span className="text-[10px] text-zinc-500">
                {t('coachSettings.stepsGoalDaily', {
                  count: formatNumber(Math.round((Number(goalStepsWeekly) || 0) / 7), undefined, locale),
                })}
              </span>
            </label>
            <input
              id="coach-goal-steps"
              type="number"
              min={3500}
              max={700000}
              step={1000}
              value={goalStepsWeekly}
              onChange={(e) => {
                setGoalStepsWeekly(e.target.value);
                setIsDirty(true);
              }}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 tabular-nums"
            />
          </div>
          <div>
            <label htmlFor="coach-goal-weight" className="block text-xs text-zinc-400 mb-1">
              {t('coachSettings.weightGoalLabel')}
            </label>
            <input
              id="coach-goal-weight"
              type="text"
              value={goalWeightKg}
              onChange={(e) => {
                setGoalWeightKg(e.target.value);
                setIsDirty(true);
              }}
              placeholder={t('coachSettings.weightGoalPlaceholder')}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 tabular-nums"
            />
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/70 border border-zinc-800/80 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Bell className="w-3.5 h-3.5 text-violet-400" />
              <span className="text-xs font-semibold text-zinc-200">
                {t('coachSettings.ntfyTitle')}
              </span>
            </div>
            <button
              type="button"
              disabled={!ntfyBaseUrl.trim() || !ntfyTopic.trim() || testNtfyMut.isPending}
              onClick={() => testNtfyMut.mutate()}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-violet-500/35 bg-violet-500/15 hover:bg-violet-500/25 disabled:opacity-40 text-[11px] font-medium text-violet-200 cursor-pointer"
            >
              <Send className="w-3 h-3" />
              <span>
                {testNtfyMut.isPending ? t('coachSettings.ntfySending') : t('coachSettings.ntfyTest')}
              </span>
            </button>
          </div>

          <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
            <input
              type="checkbox"
              checked={ntfyEnabled}
              onChange={(e) => {
                setNtfyEnabled(e.target.checked);
                setIsDirty(true);
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-violet-500"
            />
            <span>{t('coachSettings.ntfyWakeup')}</span>
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="flex items-center gap-2.5 text-xs text-zinc-300 cursor-pointer">
              <input
                type="checkbox"
                checked={perimeterReminderEnabled}
                onChange={(e) => {
                  setPerimeterReminderEnabled(e.target.checked);
                  setIsDirty(true);
                }}
                className="rounded border-zinc-700 bg-zinc-950 accent-cyan-500"
              />
              <span>
                {t('coachSettings.perimeterReminder', {
                  days: settings?.perimeterReminderIntervalDays ?? 14,
                  eve: formatTimeDisplay(settings?.perimeterReminderEveTime ?? '20:00', timeFormat),
                  day: formatTimeDisplay(settings?.perimeterReminderDayTime ?? '08:30', timeFormat),
                })}
              </span>
            </label>
            <Link
              to="/body"
              className="text-[11px] text-cyan-400 hover:text-cyan-300 underline underline-offset-2"
            >
              {t('coachSettings.configureInBody')}
            </Link>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                {t('coachSettings.ntfyServer')}
              </label>
              <input
                type="url"
                value={ntfyBaseUrl}
                onChange={(e) => {
                  setNtfyBaseUrl(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="https://ntfy.example.com"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
              />
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                {t('coachSettings.ntfyTopic')}
              </label>
              <input
                type="text"
                value={ntfyTopic}
                onChange={(e) => {
                  setNtfyTopic(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="petao-coach"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                {t('coachSettings.ntfyTokenLabel')}{' '}
                {settings?.ntfyTokenConfigured && !clearNtfyToken
                  ? t('coachSettings.ntfyTokenSaved', { masked: settings.ntfyTokenMasked })
                  : ''}
              </label>
              <div className="flex gap-1.5">
                <input
                  type="password"
                  value={ntfyToken}
                  onChange={(e) => {
                    setNtfyToken(e.target.value);
                    setIsDirty(true);
                    if (clearNtfyToken) setClearNtfyToken(false);
                  }}
                  placeholder={
                    settings?.ntfyTokenConfigured && !clearNtfyToken
                      ? '••••••••••••'
                      : t('coachSettings.ntfyTokenPlaceholder')
                  }
                  className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
                />
                {settings?.ntfyTokenConfigured && !clearNtfyToken && (
                  <button
                    type="button"
                    onClick={() => {
                      setNtfyToken('');
                      setClearNtfyToken(true);
                      setIsDirty(true);
                    }}
                    className="px-2.5 py-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-800 text-[11px] text-zinc-400 cursor-pointer shrink-0"
                  >
                    {t('dateInput.clear')}
                  </button>
                )}
              </div>
            </div>
            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                {t('coachSettings.ntfyClickUrl')}
              </label>
              <input
                type="url"
                value={ntfyClickUrl}
                onChange={(e) => {
                  setNtfyClickUrl(e.target.value);
                  setIsDirty(true);
                }}
                placeholder="https://petao.example.com/coach"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200"
              />
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saveMut.isPending}
            className="px-4 py-2 rounded-xl bg-violet-500 hover:bg-violet-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
          >
            {t('coachSettings.saveBtn')}
          </button>
        </div>
      </form>
    </section>
  );
}
