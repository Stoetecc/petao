import { Globe } from 'lucide-react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type {
  AppDateFormat,
  AppLocale,
  AppTimeFormat,
  SettingsDTO,
  UiRegionalPrefs,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { invalidateSwApiDataCache } from '../../lib/coach-recovery.js';
import { formatDateIso, formatNumber, formatTimeDisplay } from '../../lib/format.js';
import { useI18n } from '../../i18n/index.js';
import { useToast } from '../Toast.js';

export function RegionalSettingsSection({ settings }: { settings?: SettingsDTO }) {
  const { locale, dateFormat, timeFormat, t, setUiPrefs } = useI18n();
  const qc = useQueryClient();
  const toast = useToast();

  const saveMut = useMutation({
    mutationFn: (patch: Partial<UiRegionalPrefs>) =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        headers: { 'X-Petao-Mutation-Kind': 'view-prefs' },
        body: JSON.stringify(patch),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      toast.success(t('regional.saved'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('regional.saveError'));
    },
  });

  const handleChange = (patch: Partial<UiRegionalPrefs>) => {
    setUiPrefs(patch);
    if (patch.locale && patch.locale !== locale) {
      void invalidateSwApiDataCache().finally(() => {
        void qc.invalidateQueries();
      });
    }
    if (settings) {
      saveMut.mutate(patch);
    }
  };

  return (
    <section className="space-y-4 pt-2">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex items-start gap-3">
          <div className="w-8 h-8 rounded-xl bg-zinc-900 border border-zinc-800 flex items-center justify-center shrink-0 mt-0.5">
            <Globe className="w-4 h-4 text-zinc-200" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-zinc-100 tracking-tight">
              {t('regional.title')}
            </h2>
            <p className="text-xs text-zinc-400 mt-0.5">{t('regional.description')}</p>
          </div>
        </div>
      </div>

      <div className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div>
            <label htmlFor="settings-locale" className="block text-xs text-zinc-400 mb-1">
              {t('regional.localeLabel')}
            </label>
            <select
              id="settings-locale"
              value={locale}
              onChange={(e) => handleChange({ locale: e.target.value as AppLocale })}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600 cursor-pointer"
            >
              <option value="es">{t('regional.localeEs')}</option>
              <option value="en">{t('regional.localeEn')}</option>
            </select>
          </div>

          <div>
            <label htmlFor="settings-date-format" className="block text-xs text-zinc-400 mb-1">
              {t('regional.dateFormatLabel')}
            </label>
            <select
              id="settings-date-format"
              value={dateFormat}
              onChange={(e) => handleChange({ dateFormat: e.target.value as AppDateFormat })}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600 cursor-pointer"
            >
              <option value="dd/mm/yyyy">{t('regional.dateFormatDmy')}</option>
              <option value="mm/dd/yyyy">{t('regional.dateFormatMdy')}</option>
            </select>
          </div>

          <div>
            <label htmlFor="settings-time-format" className="block text-xs text-zinc-400 mb-1">
              {t('regional.timeFormatLabel')}
            </label>
            <select
              id="settings-time-format"
              value={timeFormat}
              onChange={(e) => handleChange({ timeFormat: e.target.value as AppTimeFormat })}
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-100 focus:outline-none focus:border-zinc-600 cursor-pointer"
            >
              <option value="24h">{t('regional.timeFormat24h')}</option>
              <option value="12h">{t('regional.timeFormat12h')}</option>
            </select>
          </div>
        </div>

        <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-200 tabular-nums">
          <span>
            {t('regional.preview', {
              date: formatDateIso('2026-12-24', dateFormat),
              time: formatTimeDisplay('21:30', timeFormat),
              number: formatNumber(12500.5, undefined, locale),
            })}
          </span>
        </div>

        <p className="text-[11px] text-zinc-500 leading-relaxed">{t('regional.note')}</p>
      </div>
    </section>
  );
}
