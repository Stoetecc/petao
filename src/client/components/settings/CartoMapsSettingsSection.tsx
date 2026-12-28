import { useEffect, useState, type FormEvent } from 'react';
import { CheckCircle2, Eye, EyeOff, Map as MapIcon } from 'lucide-react';
import type { SettingsDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { SettingsSection } from './SettingsSectionPrimitives.js';

interface CartoMapsSettingsSectionProps {
  settings: SettingsDTO | undefined;
  isSavingSettings: boolean;
  onSaveSettings: (payload: Record<string, unknown>, onSuccess?: () => void) => void;
}

export function CartoMapsSettingsSection({
  settings,
  isSavingSettings,
  onSaveSettings,
}: CartoMapsSettingsSectionProps) {
  const { t } = useI18n();
  const [cartoApiKey, setCartoApiKey] = useState('');
  const [cartoDirty, setCartoDirty] = useState(false);
  const [showCartoKey, setShowCartoKey] = useState(false);

  useEffect(() => {
    if (!settings || cartoDirty) return;
    setCartoApiKey(settings.cartoApiKey ?? '');
  }, [settings, cartoDirty]);

  const handleSaveCarto = (e: FormEvent) => {
    e.preventDefault();
    onSaveSettings({ cartoApiKey: cartoApiKey.trim() }, () => {
      setCartoDirty(false);
    });
  };

  return (
      <SettingsSection
        id="maps"
        icon={MapIcon}
        iconClassName="text-sky-400"
        title={t('settings.mapsSectionTitle')}
        description={t('settings.mapsSectionDesc')}
        meta={settings?.cartoApiKey ? t('settings.mapsMetaActive') : t('settings.mapsMetaEmpty')}
      >
        <form
          onSubmit={handleSaveCarto}
          className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-200">{t('settings.mapsKeyTitle')}</span>
            {settings?.cartoApiKey ? (
              <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {t('settings.mapsKeyActive')}
              </span>
            ) : (
              <span className="text-[11px] text-zinc-500">{t('settings.mapsKeyEmpty')}</span>
            )}
          </div>

          <div className="space-y-1.5">
            <label htmlFor="settings-carto-api-key" className="block text-xs text-zinc-400">
              {t('settings.mapsKeyLabel')}
            </label>
            <div className="flex items-center gap-2">
              <input
                id="settings-carto-api-key"
                type={showCartoKey ? 'text' : 'password'}
                autoComplete="off"
                value={cartoApiKey}
                onChange={(e) => {
                  setCartoDirty(true);
                  setCartoApiKey(e.target.value);
                }}
                placeholder="cb1_..."
                className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-200 focus:outline-none focus:border-sky-500/60"
              />
              <button
                type="button"
                onClick={() => setShowCartoKey((v) => !v)}
                aria-label={showCartoKey ? t('settings.mapsKeyHide') : t('settings.mapsKeyShow')}
                title={showCartoKey ? t('settings.mapsKeyHideTitle') : t('settings.mapsKeyShowTitle')}
                className="p-2 rounded-xl border border-zinc-800 bg-zinc-950 hover:bg-zinc-900 text-zinc-400 hover:text-zinc-200 cursor-pointer shrink-0"
              >
                {showCartoKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
            <p className="text-[11px] text-zinc-500 leading-relaxed">{t('settings.mapsKeyHint')}</p>
          </div>

          <div className="flex flex-wrap items-center justify-end gap-2">
            {settings?.cartoApiKey && (
              <button
                type="button"
                disabled={isSavingSettings}
                onClick={() => {
                  onSaveSettings({ cartoApiKey: '' });
                }}
                className="px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 text-xs text-zinc-300 cursor-pointer"
              >
                {t('settings.mapsKeyRemove')}
              </button>
            )}
            <button
              type="submit"
              disabled={isSavingSettings || !settings}
              className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('settings.mapsKeySave')}
            </button>
          </div>

          <div className="pt-3 border-t border-zinc-800/80">
            <label className="flex items-start justify-between gap-3 cursor-pointer">
              <div className="space-y-0.5">
                <span className="block text-xs font-semibold text-zinc-200">
                  {t('settings.reverseGeocodeTitle')}
                </span>
                <span className="block text-[11px] text-zinc-500 leading-relaxed">
                  {t('settings.reverseGeocodeDesc')}
                </span>
              </div>
              <input
                type="checkbox"
                checked={settings?.reverseGeocodeEnabled ?? true}
                disabled={!settings || isSavingSettings}
                onChange={(e) => {
                  onSaveSettings({ reverseGeocodeEnabled: e.target.checked });
                }}
                className="mt-0.5 rounded border-zinc-700 bg-zinc-950 accent-sky-500 h-4 w-4 shrink-0"
              />
            </label>
          </div>
        </form>
      </SettingsSection>
  );
}
