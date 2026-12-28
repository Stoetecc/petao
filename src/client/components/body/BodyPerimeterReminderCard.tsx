import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Bell, BookOpen, CheckCircle2, Clock, Ruler, Send, Settings2 } from 'lucide-react';
import {
  DEFAULT_NTFY_BASE_URL,
  DEFAULT_PERIMETER_REMINDER_DAY_TIME,
  DEFAULT_PERIMETER_REMINDER_EVE_TIME,
  DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS,
} from '../../../shared/defaults.js';
import type { BodyPerimeterReminderDTO, SettingsDTO } from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { formatDateIso } from '../../lib/format.js';
import { DateInput } from '../DateInput.js';
import { TimeInput } from '../TimeInput.js';
import { useToast } from '../Toast.js';
import { useI18n } from '../../i18n/index.js';

const INTERVAL_PRESETS = [
  { days: 7, label: '7d' },
  { days: 14, label: '14d · Rec.' },
  { days: 21, label: '21d' },
  { days: 30, label: '30d' },
];

function shiftIsoSimple(dateIso: string, days: number): string {
  const [y, m, d] = dateIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y!, m! - 1, d!, 12, 0, 0));
  dt.setUTCDate(dt.getUTCDate() + days);
  return dt.toISOString().slice(0, 10);
}

function formatShortDdMm(dateIso: string): string {
  return formatDateIso(dateIso).slice(0, 5);
}

export function BodyPerimeterReminderCard({
  reminder,
  todayIso,
  onOpenPerimeterLog,
}: {
  reminder: BodyPerimeterReminderDTO;
  todayIso: string;
  onOpenPerimeterLog?: () => void;
}) {
  const toast = useToast();
  const { t } = useI18n();
  const qc = useQueryClient();

  const settingsQ = useQuery({
    queryKey: ['settings'],
    queryFn: () => apiFetch<SettingsDTO>('/api/settings'),
  });

  const [guideOpen, setGuideOpen] = useState(false);
  const [configOpen, setConfigOpen] = useState(false);
  const [enabled, setEnabled] = useState(reminder.enabled);
  const [intervalDays, setIntervalDays] = useState(String(reminder.intervalDays));
  const [eveTime, setEveTime] = useState(reminder.eveTime);
  const [dayTime, setDayTime] = useState(reminder.dayTime);
  const [nextDate, setNextDate] = useState(reminder.nextDueDateIso ?? '');
  const [isNextDateValid, setIsNextDateValid] = useState(true);
  const [isDirty, setIsDirty] = useState(false);

  useEffect(() => {
    if (isDirty) return;
    const s = settingsQ.data;
    setEnabled(s?.perimeterReminderEnabled ?? reminder.enabled);
    setIntervalDays(String(s?.perimeterReminderIntervalDays ?? reminder.intervalDays));
    setEveTime(s?.perimeterReminderEveTime ?? reminder.eveTime);
    setDayTime(s?.perimeterReminderDayTime ?? reminder.dayTime);
    setNextDate(s?.perimeterReminderNextDate ?? reminder.nextDueDateIso ?? '');
  }, [settingsQ.data, reminder, isDirty]);

  const saveMut = useMutation({
    mutationFn: () => {
      const parsedInterval = Math.round(Number(intervalDays));
      if (!Number.isFinite(parsedInterval) || parsedInterval < 7 || parsedInterval > 60) {
        throw new Error(t('body.rem.errInterval'));
      }
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(eveTime)) {
        throw new Error(t('body.rem.errEveTime'));
      }
      if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(dayTime)) {
        throw new Error(t('body.rem.errDayTime'));
      }
      if (!isNextDateValid) {
        throw new Error(t('body.rem.errDate'));
      }

      const cleanNext = nextDate.trim();
      return apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          perimeterReminderEnabled: enabled,
          perimeterReminderIntervalDays: parsedInterval,
          perimeterReminderEveTime: eveTime,
          perimeterReminderDayTime: dayTime,
          perimeterReminderNextDate: cleanNext ? cleanNext : null,
        }),
      });
    },
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      setIsDirty(false);
      setConfigOpen(false);
      toast.success(t('body.rem.toastSaved'));
      void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('body.rem.toastSaveError'));
    },
  });

  const testNtfyMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; baseUrl: string; topic: string }>('/api/settings/ntfy/test', {
        method: 'POST',
        body: JSON.stringify({ kind: 'perimeter_day' }),
      }),
    onSuccess: (res) => {
      toast.success(t('body.rem.toastTestOk', { base: res.baseUrl, topic: res.topic }));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('body.rem.toastTestError'));
    },
  });

  const handleToggleEnabled = (checked: boolean) => {
    setEnabled(checked);
    setIsDirty(true);
    if (checked && (!nextDate.trim() || nextDate.trim() < todayIso)) {
      setNextDate(shiftIsoSimple(todayIso, 1));
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  const s = settingsQ.data;
  const ntfyBase = s?.ntfyBaseUrl || DEFAULT_NTFY_BASE_URL;
  const ntfyTopic = s?.ntfyTopic || 'petao-coach';
  const usingDefaultNtfyUnverified =
    !s?.ntfyEnabled && ntfyBase === DEFAULT_NTFY_BASE_URL && ntfyTopic === 'petao-coach';

  let statusBadge: { text: string; cls: string; subtext: string };
  switch (reminder.status) {
    case 'due_today':
      statusBadge = {
        text: t('body.rem.dueToday'),
        cls: 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200',
        subtext: t('body.rem.dueTodaySub', { days: reminder.intervalDays, eve: reminder.eveTime, day: reminder.dayTime }),
      };
      break;
    case 'overdue': {
      const overdueDays = Math.abs(reminder.daysUntilDue ?? 0);
      statusBadge = {
        text: t('body.rem.overdue', { n: overdueDays, unit: overdueDays === 1 ? t('body.rem.dayOne') : t('body.rem.dayMany') }),
        cls: 'bg-amber-500/15 border-amber-500/40 text-amber-200',
        subtext: t('body.rem.overdueSub', { date: reminder.nextDueDateIso ? formatShortDdMm(reminder.nextDueDateIso) : '—', days: reminder.intervalDays }),
      };
      break;
    }
    case 'eve':
      statusBadge = {
        text: t('body.rem.eve', { date: reminder.nextDueDateIso ? formatShortDdMm(reminder.nextDueDateIso) : '—' }),
        cls: 'bg-cyan-500/10 border-cyan-500/30 text-cyan-300',
        subtext: t('body.rem.eveSub', { eve: reminder.eveTime, day: reminder.dayTime }),
      };
      break;
    case 'upcoming':
      statusBadge = {
        text: t('body.rem.upcoming', { date: reminder.nextDueDateIso ? formatShortDdMm(reminder.nextDueDateIso) : '—', n: reminder.daysUntilDue ?? 0 }),
        cls: 'bg-zinc-900 border-zinc-700 text-zinc-200',
        subtext: t('body.rem.upcomingSub', { days: reminder.intervalDays, eve: reminder.eveTime, day: reminder.dayTime }),
      };
      break;
    case 'unscheduled':
      statusBadge = {
        text: t('body.rem.unscheduled'),
        cls: 'bg-zinc-900 border-zinc-700 text-zinc-300',
        subtext: t('body.rem.unscheduledSub'),
      };
      break;
    default:
      statusBadge = {
        text: t('body.rem.disabledText', { days: DEFAULT_PERIMETER_REMINDER_INTERVAL_DAYS }),
        cls: 'bg-zinc-900 border-zinc-800 text-zinc-400',
        subtext:
          reminder.lastMeasuredDateIso && reminder.daysSinceLast !== null
            ? t('body.rem.disabledSubLast', { date: formatShortDdMm(reminder.lastMeasuredDateIso), n: reminder.daysSinceLast })
            : t('body.rem.disabledSubDefault'),
      };
  }

  return (
    <div className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 sm:p-3.5 space-y-3">
      {/* Compact bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-start gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/10 border border-cyan-500/25 flex items-center justify-center text-cyan-400 shrink-0 mt-0.5">
            <Bell className="w-4 h-4" />
          </div>
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-medium ${statusBadge.cls}`}
              >
                {reminder.status === 'due_today' || reminder.status === 'eve' ? (
                  <Clock className="w-3 h-3 shrink-0" />
                ) : reminder.enabled ? (
                  <CheckCircle2 className="w-3 h-3 shrink-0 text-cyan-400" />
                ) : (
                  <Ruler className="w-3 h-3 shrink-0" />
                )}
                <span>{statusBadge.text}</span>
              </span>
            </div>
            <p className="text-[11px] text-zinc-500 truncate">{statusBadge.subtext}</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(reminder.status === 'due_today' || reminder.status === 'overdue') &&
            onOpenPerimeterLog && (
              <button
                type="button"
                onClick={onOpenPerimeterLog}
                className="px-2.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-zinc-950 font-semibold text-[11px] cursor-pointer"
              >
                {t('body.rem.logNow')}
              </button>
            )}
          <button
            type="button"
            onClick={() => setGuideOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
              guideOpen
                ? 'bg-zinc-800 border-zinc-600 text-zinc-100'
                : 'bg-zinc-900/90 border-zinc-800 hover:border-zinc-700 text-zinc-300'
            }`}
          >
            <BookOpen className="w-3 h-3 text-cyan-400" />
            <span>{t('body.rem.howTo')}</span>
          </button>
          <button
            type="button"
            onClick={() => setConfigOpen((v) => !v)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border text-[11px] cursor-pointer transition-colors ${
              configOpen
                ? 'bg-cyan-500/15 border-cyan-500/40 text-cyan-200'
                : 'bg-zinc-900/90 border-zinc-800 hover:border-zinc-700 text-zinc-200'
            }`}
          >
            <Settings2 className="w-3 h-3 text-cyan-400" />
            <span>{reminder.enabled ? t('body.rem.configure') : t('body.rem.enable')}</span>
          </button>
        </div>
      </div>

      {/* Collapsible reliable measurement guide */}
      {guideOpen && (
        <div className="rounded-xl bg-zinc-900/80 border border-zinc-800 p-3 space-y-2 text-[11px] text-zinc-300">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-zinc-100">
              {t('body.rem.guideTitle')}
            </span>
            <span className="text-[10px] text-cyan-300/90">
              {t('body.rem.guideHint')}
            </span>
          </div>
          <p className="text-zinc-400">
            {t('body.rem.guideIntro')}
          </p>
          <ul className="space-y-1 text-zinc-300 list-disc list-inside">
            <li>
              <strong>{t('body.rem.g1Bold')}</strong>{t('body.rem.g1Text')}
            </li>
            <li>
              <strong>{t('body.rem.g2Bold')}</strong>{t('body.rem.g2Text')}
            </li>
            <li>
              <strong>{t('body.rem.g3Bold')}</strong>{t('body.rem.g3Text')}
            </li>
            <li>
              <strong>{t('body.rem.g4Bold')}</strong>{t('body.rem.g4Text')}
            </li>
          </ul>
        </div>
      )}

      {/* Collapsible reminder settings */}
      {configOpen && (
        <form
          onSubmit={handleSubmit}
          className="rounded-xl bg-zinc-900/80 border border-cyan-500/25 p-3.5 space-y-3"
        >
          <label className="flex items-center gap-2.5 text-xs text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={enabled}
              onChange={(e) => handleToggleEnabled(e.target.checked)}
              className="rounded border-zinc-700 bg-zinc-950 accent-cyan-500"
            />
            <span>{t('body.rem.enableCheck')}</span>
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">{t('body.rem.intervalLabel')}</label>
              <div className="flex flex-wrap gap-1 mb-1.5">
                {INTERVAL_PRESETS.map((p) => {
                  const active = Number(intervalDays) === p.days;
                  return (
                    <button
                      key={p.days}
                      type="button"
                      onClick={() => {
                        setIntervalDays(String(p.days));
                        setIsDirty(true);
                      }}
                      className={`px-2 py-0.5 rounded-md border text-[10px] cursor-pointer ${
                        active
                          ? 'bg-cyan-500/20 border-cyan-500/45 text-cyan-200 font-medium'
                          : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      {p.days === 14 ? t('body.rem.rec14') : p.label}
                    </button>
                  );
                })}
              </div>
              <input
                type="number"
                min={7}
                max={60}
                value={intervalDays}
                onChange={(e) => {
                  setIntervalDays(e.target.value);
                  setIsDirty(true);
                }}
                className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-cyan-500/60"
              />
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {t('body.rem.eveLabel')}
              </label>
              <TimeInput
                value={eveTime}
                onChange={(next) => {
                  setEveTime(next || DEFAULT_PERIMETER_REMINDER_EVE_TIME);
                  setIsDirty(true);
                }}
                ariaLabel={t('body.rem.eveLabel')}
                className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center gap-1 text-xs text-zinc-100 tabular-nums focus-within:border-cyan-500/60"
              />
              <p className="text-[10px] text-zinc-500 mt-1">{t('body.rem.eveHint')}</p>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">
                {t('body.rem.dayLabel')}
              </label>
              <TimeInput
                value={dayTime}
                onChange={(next) => {
                  setDayTime(next || DEFAULT_PERIMETER_REMINDER_DAY_TIME);
                  setIsDirty(true);
                }}
                ariaLabel={t('body.rem.dayLabel')}
                className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center gap-1 text-xs text-zinc-100 tabular-nums focus-within:border-cyan-500/60"
              />
              <p className="text-[10px] text-zinc-500 mt-1">{t('body.rem.dayHint')}</p>
            </div>

            <div>
              <label className="block text-[11px] text-zinc-400 mb-1">{t('body.rem.nextLabel')}</label>
              <DateInput
                value={nextDate}
                onValidityChange={setIsNextDateValid}
                onChange={(iso) => {
                  setNextDate(iso);
                  setIsDirty(true);
                }}
                placeholder={t('body.rem.nextPlaceholder')}
                className="w-full h-9 px-3 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 tabular-nums focus:outline-none focus:border-cyan-500/60"
              />
              <p className="text-[10px] text-zinc-500 mt-1">
                {t('body.rem.nextHint', { n: Number(intervalDays) || 14 })}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-zinc-800/80 text-[11px]">
            <div className="space-y-0.5 text-zinc-400">
              <div>
                {t('body.rem.ntfyDest')} <code className="text-zinc-200">{ntfyBase}/{ntfyTopic}</code>{' '}
                <Link to="/settings" className="text-cyan-400 hover:text-cyan-300 underline ml-1">
                  {t('body.rem.configNtfy')}
                </Link>
              </div>
              {usingDefaultNtfyUnverified && (
                <p className="text-amber-300/90 text-[10px]">
                  {t('body.rem.unverifiedWarn')}
                </p>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={testNtfyMut.isPending}
                onClick={() => testNtfyMut.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
              >
                <Send className="w-3 h-3 text-cyan-400" />
                <span>{testNtfyMut.isPending ? t('body.rem.sending') : t('body.rem.testBtn')}</span>
              </button>
              <button
                type="submit"
                disabled={saveMut.isPending || !isNextDateValid}
                className="px-3.5 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
              >
                {saveMut.isPending ? t('body.rem.saving') : t('body.rem.saveBtn')}
              </button>
            </div>
          </div>
        </form>
      )}
    </div>
  );
}
