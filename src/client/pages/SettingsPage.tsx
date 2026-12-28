import { useEffect } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Dumbbell, Sparkles } from 'lucide-react';
import { useLocation } from 'react-router-dom';
import type { SettingsDTO } from '../../shared/types.js';
import { useI18n } from '../i18n/index.js';
import { apiFetch } from '../lib/api.js';
import { useSettings } from '../lib/useSettings.js';
import { HevySettingsSection } from '../components/fitness/HevySettingsSection.js';
import { CoachSettingsSection } from '../components/health-coach/CoachSettingsSection.js';
import { CartoMapsSettingsSection } from '../components/settings/CartoMapsSettingsSection.js';
import { ExternalApiSettingsSection } from '../components/settings/ExternalApiSettingsSection.js';
import { HealthWearablesSettingsSection } from '../components/settings/HealthWearablesSettingsSection.js';
import { RegionalSettingsSection } from '../components/settings/RegionalSettingsSection.js';
import { SecurityBackupsSettingsSection } from '../components/settings/SecurityBackupsSettingsSection.js';
import { SettingsSection } from '../components/settings/SettingsSectionPrimitives.js';
import { TrazaMusicSettingsSection } from '../components/settings/TrazaMusicSettingsSection.js';
import { useToast } from '../components/Toast.js';

export function SettingsPage() {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const location = useLocation();

  useEffect(() => {
    if (location.hash === '#hevy') {
      document.getElementById('hevy')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (location.hash === '#google-health') {
      document.getElementById('google-health')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else if (location.hash === '#maps') {
      document.getElementById('maps')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [location.hash]);

  const settingsQ = useSettings();

  const saveSettingsMut = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(payload),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['settings'], updated);
      toast.success(t('settings.saved'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.saveError'));
    },
  });

  const handleSaveSettings = (payload: Record<string, unknown>, onSuccess?: () => void) => {
    saveSettingsMut.mutate(payload, {
      onSuccess: () => {
        onSuccess?.();
      },
    });
  };

  return (
    <div className="space-y-8">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{t('settings.title')}</h1>
        <p className="text-sm text-zinc-400">{t('settings.subtitle')}</p>
      </div>

      {/* 0. Idioma y formato regional */}
      <RegionalSettingsSection settings={settingsQ.data} />

      {/* 1. Salud y Wearables */}
      <HealthWearablesSettingsSection
        settings={settingsQ.data}
        isSavingSettings={saveSettingsMut.isPending}
        onSaveSettings={handleSaveSettings}
      />

      {/* 2. Coach IA */}
      <SettingsSection
        icon={Sparkles}
        iconClassName="text-violet-400"
        title={t('settings.coachSectionTitle')}
        description={t('settings.coachSectionDesc')}
      >
        <div className="max-w-3xl">
          <CoachSettingsSection settings={settingsQ.data} />
        </div>
      </SettingsSection>

      {/* 3. Música (Traza / Last.fm) */}
      <TrazaMusicSettingsSection
        settings={settingsQ.data}
        isSavingSettings={saveSettingsMut.isPending}
        onSaveSettings={handleSaveSettings}
      />

      {/* 3.5. Hevy (Red social de fuerza) */}
      <SettingsSection
        id="hevy"
        icon={Dumbbell}
        iconClassName="text-sky-400"
        title={t('settings.hevySectionTitle')}
        description={t('settings.hevySectionDesc')}
      >
        <HevySettingsSection
          settings={settingsQ.data}
          onSettingsUpdated={(updated) => qc.setQueryData(['settings'], updated)}
        />
      </SettingsSection>

      {/* 3.6. Mapas y Rutas GPS (CARTO) */}
      <CartoMapsSettingsSection
        settings={settingsQ.data}
        isSavingSettings={saveSettingsMut.isPending}
        onSaveSettings={handleSaveSettings}
      />

      {/* 4. API Externa a Demanda */}
      <ExternalApiSettingsSection settings={settingsQ.data} />

      {/* 5. Seguridad & Backups */}
      <SecurityBackupsSettingsSection settings={settingsQ.data} />
    </div>
  );
}
