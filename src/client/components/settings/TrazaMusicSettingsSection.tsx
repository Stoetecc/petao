import { useEffect, useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { CheckCircle2, Music, RefreshCw } from 'lucide-react';
import type { SettingsDTO, TrazaMusicStatusDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { apiFetch } from '../../lib/api.js';
import { formatNumber, formatRelativeTime } from '../../lib/format.js';
import { useToast } from '../Toast.js';
import { SettingsSection } from './SettingsSectionPrimitives.js';

interface TrazaMusicSettingsSectionProps {
  settings: SettingsDTO | undefined;
  isSavingSettings: boolean;
  onSaveSettings: (payload: Record<string, unknown>, onSuccess?: () => void) => void;
}

export function TrazaMusicSettingsSection({
  settings,
  isSavingSettings,
  onSaveSettings,
}: TrazaMusicSettingsSectionProps) {
  const { locale, t } = useI18n();
  const toast = useToast();

  const [trazaMusicEnabled, setTrazaMusicEnabled] = useState(false);
  const [trazaMusicBaseUrl, setTrazaMusicBaseUrl] = useState('');
  const [trazaMusicToken, setTrazaMusicToken] = useState('');
  const [trazaMusicDirty, setTrazaMusicDirty] = useState(false);
  const [trazaMusicStatus, setTrazaMusicStatus] = useState<TrazaMusicStatusDTO | null>(null);

  useEffect(() => {
    if (!settings || trazaMusicDirty) return;
    setTrazaMusicEnabled(settings.trazaMusicEnabled);
    setTrazaMusicBaseUrl(settings.trazaMusicBaseUrl);
  }, [settings, trazaMusicDirty]);

  const testTrazaMusicMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; status: TrazaMusicStatusDTO }>('/api/settings/traza-music/test', {
        method: 'POST',
        body: JSON.stringify({
          trazaMusicBaseUrl: trazaMusicBaseUrl.trim(),
          ...(trazaMusicToken.trim() ? { trazaMusicToken: trazaMusicToken.trim() } : {}),
        }),
      }),
    onSuccess: (res) => {
      setTrazaMusicStatus(res.status);
      toast.success(
        t('settings.trazaConnected', {
          count: formatNumber(res.status.totalScrobbles, undefined, locale),
        })
      );
    },
    onError: (err) => {
      setTrazaMusicStatus(null);
      toast.error(err instanceof Error ? err.message : t('settings.trazaError'));
    },
  });

  const handleSaveTrazaMusic = (e: FormEvent) => {
    e.preventDefault();
    const payload: Record<string, unknown> = {
      trazaMusicEnabled,
      trazaMusicBaseUrl: trazaMusicBaseUrl.trim(),
    };
    if (trazaMusicToken.trim()) {
      payload.trazaMusicToken = trazaMusicToken.trim();
    }
    onSaveSettings(payload, () => {
      setTrazaMusicDirty(false);
      setTrazaMusicToken('');
    });
  };

  return (
      <SettingsSection
        icon={Music}
        iconClassName="text-amber-400"
        title={t('settings.musicSectionTitle')}
        description={t('settings.musicSectionDesc')}
      >
        <form
          onSubmit={handleSaveTrazaMusic}
          className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer">
              <input
                type="checkbox"
                checked={trazaMusicEnabled}
                onChange={(e) => {
                  setTrazaMusicDirty(true);
                  setTrazaMusicEnabled(e.target.checked);
                }}
                className="rounded border-zinc-700 bg-zinc-950 text-amber-500 focus:ring-amber-500/40"
              />
              <span>{t('settings.musicToggle')}</span>
            </label>
            {settings?.trazaMusicTokenConfigured ? (
              <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" />{' '}
                {t('settings.musicTokenSaved', { masked: settings.trazaMusicTokenMasked })}
              </span>
            ) : (
              <span className="text-[11px] text-zinc-500">{t('settings.musicTokenMissing')}</span>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-zinc-400 mb-1">{t('settings.musicBaseUrl')}</label>
              <input
                type="url"
                value={trazaMusicBaseUrl}
                onChange={(e) => {
                  setTrazaMusicDirty(true);
                  setTrazaMusicBaseUrl(e.target.value);
                }}
                placeholder="https://traza.example.com"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-500/60"
              />
            </div>

            <div>
              <label className="block text-xs text-zinc-400 mb-1">
                {t('settings.musicTokenLabel')}
              </label>
              <input
                type="password"
                value={trazaMusicToken}
                onChange={(e) => setTrazaMusicToken(e.target.value)}
                placeholder={
                  settings?.trazaMusicTokenConfigured
                    ? t('settings.musicTokenPlaceholderKeep')
                    : t('settings.musicTokenPlaceholderNew')
                }
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-amber-500/60"
              />
            </div>
          </div>

          {trazaMusicStatus && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2 text-[11px] text-emerald-200 flex flex-wrap gap-x-4 gap-y-1 tabular-nums">
              <span>
                {t('settings.musicScrobbles')}{' '}
                <strong>{formatNumber(trazaMusicStatus.totalScrobbles, undefined, locale)}</strong>
              </span>
              <span>
                {t('settings.musicTracksAi')}{' '}
                <strong>{formatNumber(trazaMusicStatus.tracksWithFeatures, undefined, locale)}</strong> /{' '}
                {formatNumber(trazaMusicStatus.totalTracks, undefined, locale)}
              </span>
              {trazaMusicStatus.lastLastfmSyncAt && (
                <span>
                  {t('settings.musicLastSync', {
                    time: formatRelativeTime(trazaMusicStatus.lastLastfmSyncAt, locale),
                  })}
                </span>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={testTrazaMusicMut.isPending || !trazaMusicBaseUrl.trim()}
              onClick={() => testTrazaMusicMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-500/40 bg-amber-500/10 hover:bg-amber-500/20 disabled:opacity-40 text-amber-200 text-xs font-medium cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${testTrazaMusicMut.isPending ? 'animate-spin' : ''}`} />
              <span>{t('settings.testConnection')}</span>
            </button>
            <button
              type="submit"
              disabled={isSavingSettings || !settings}
              className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('settings.musicSave')}
            </button>
          </div>
        </form>
      </SettingsSection>
  );
}
