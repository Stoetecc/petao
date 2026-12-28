import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  CheckCircle2,
  FolderSync,
  Link2,
  RefreshCw,
} from 'lucide-react';
import type {
  HevyRoutineSyncResultDTO,
  HevyStatusDTO,
  SettingsDTO,
} from '../../../shared/types.js';
import { apiFetch } from '../../lib/api.js';
import { useI18n } from '../../i18n/index.js';
import { useToast } from '../Toast.js';
import { HevyMappingModal } from './HevyMappingModal.js';

interface HevySettingsSectionProps {
  settings: SettingsDTO | undefined;
  onSettingsUpdated: (updated: SettingsDTO) => void;
}

export function HevySettingsSection({ settings, onSettingsUpdated }: HevySettingsSectionProps) {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const [hevyEnabled, setHevyEnabled] = useState(false);
  const [hevyAutoSyncWorkouts, setHevyAutoSyncWorkouts] = useState(true);
  const [hevyApiKey, setHevyApiKey] = useState('');
  const [dirty, setDirty] = useState(false);
  const [mappingModalOpen, setMappingModalOpen] = useState(false);
  const [lastRoutineResult, setLastRoutineResult] = useState<HevyRoutineSyncResultDTO | null>(null);

  useEffect(() => {
    if (!settings || dirty) return;
    setHevyEnabled(settings.hevyEnabled);
    setHevyAutoSyncWorkouts(settings.hevyAutoSyncWorkouts);
  }, [settings, dirty]);

  const statusQ = useQuery({
    queryKey: ['hevy-status'],
    queryFn: () => apiFetch<HevyStatusDTO>('/api/settings/hevy/status'),
  });

  const saveMut = useMutation({
    mutationFn: () =>
      apiFetch<SettingsDTO>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify({
          hevyEnabled,
          hevyAutoSyncWorkouts,
          ...(hevyApiKey.trim() ? { hevyApiKey: hevyApiKey.trim() } : {}),
        }),
      }),
    onSuccess: (updated) => {
      onSettingsUpdated(updated);
      setDirty(false);
      setHevyApiKey('');
      void qc.invalidateQueries({ queryKey: ['hevy-status'] });
      toast.success(t('hevySettings.saved'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('hevySettings.saveError'));
    },
  });

  const testAndSyncMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; status: HevyStatusDTO }>('/api/settings/hevy/test', {
        method: 'POST',
        body: JSON.stringify({
          ...(hevyApiKey.trim() ? { hevyApiKey: hevyApiKey.trim() } : {}),
        }),
      }),
    onSuccess: (res) => {
      qc.setQueryData(['hevy-status'], res.status);
      void qc.invalidateQueries({ queryKey: ['settings'] });
      void qc.invalidateQueries({ queryKey: ['hevy-mappings'] });
      toast.success(
        t('hevySettings.connected', {
          username: res.status.account?.username ?? 'ok',
          count: res.status.templatesCount,
        })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('hevySettings.connectError'));
    },
  });

  const syncRoutinesMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; summary: HevyRoutineSyncResultDTO }>(
        '/api/settings/hevy/sync-routines',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      setLastRoutineResult(res.summary);
      toast.success(
        t('hevySettings.routinesSynced', {
          synced: res.summary.synced,
          skipped: res.summary.skippedUnmapped,
        })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('hevySettings.routinesError'));
    },
  });

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    saveMut.mutate();
  };

  const st = statusQ.data;

  return (
    <>
      <form
        onSubmit={handleSubmit}
        className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="inline-flex items-center gap-2 text-xs font-medium text-zinc-200 cursor-pointer">
            <input
              type="checkbox"
              checked={hevyEnabled}
              onChange={(e) => {
                setDirty(true);
                setHevyEnabled(e.target.checked);
              }}
              className="rounded border-zinc-700 bg-zinc-950 text-sky-500 focus:ring-sky-500/40"
            />
            <span>{t('hevySettings.enable')}</span>
          </label>

          {settings?.hevyApiKeyConfigured ? (
            <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" />{' '}
              {t('hevySettings.keySaved', { masked: settings.hevyApiKeyMasked })}
            </span>
          ) : (
            <span className="text-[11px] text-zinc-500">{t('hevySettings.keyMissing')}</span>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-end">
          <div>
            <label className="block text-xs text-zinc-400 mb-1">
              {t('hevySettings.keyLabel')}
            </label>
            <input
              type="password"
              value={hevyApiKey}
              onChange={(e) => setHevyApiKey(e.target.value)}
              placeholder={
                settings?.hevyApiKeyConfigured
                  ? t('hevySettings.keyPlaceholderKeep')
                  : t('hevySettings.keyPlaceholderNew')
              }
              className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200 focus:outline-none focus:border-sky-500/60"
            />
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-zinc-300 pb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={hevyAutoSyncWorkouts}
              onChange={(e) => {
                setDirty(true);
                setHevyAutoSyncWorkouts(e.target.checked);
              }}
              className="rounded border-zinc-700 bg-zinc-950 text-sky-500 focus:ring-sky-500/40"
            />
            <span>{t('hevySettings.autoSync')}</span>
          </label>
        </div>

        {st && (st.account || st.templatesCount > 0) && (
          <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 px-3 py-2.5 text-[11px] text-zinc-300 flex flex-wrap items-center gap-x-4 gap-y-1.5 tabular-nums">
            {st.account && (
              <span className="inline-flex items-center gap-1.5 text-sky-300 font-medium">
                @{st.account.username}
                {st.account.isPro && (
                  <span className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-[10px]">
                    Pro
                  </span>
                )}
              </span>
            )}
            <span>
              {t('hevySettings.catalog')} <strong>{st.templatesCount}</strong>{' '}
              {t('hevySettings.templates')}
            </span>
            <span>
              {t('hevySettings.mappings')} <strong>{st.mappedTargetsCount}</strong> /{' '}
              {st.totalTargetsCount}
            </span>
            <span>
              {t('hevySettings.workoutsInHevy')} <strong>{st.syncedWorkoutsCount}</strong> /{' '}
              {st.eligibleWorkoutsCount}
            </span>
            {st.pendingMappingWorkoutsCount > 0 && (
              <span className="text-amber-300">
                {t('hevySettings.pendingMapping')}{' '}
                <strong>{st.pendingMappingWorkoutsCount}</strong>
              </span>
            )}
            {st.errorWorkoutsCount > 0 && (
              <span className="text-rose-300">
                {t('hevySettings.withError')} <strong>{st.errorWorkoutsCount}</strong>
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={!st || st.templatesCount === 0}
              onClick={() => setMappingModalOpen(true)}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 text-xs font-medium text-zinc-200 cursor-pointer"
            >
              <Link2 className="w-3.5 h-3.5 text-sky-400" />
              <span>
                {t('hevySettings.mappingBtn', {
                  mapped: st?.mappedTargetsCount ?? 0,
                  total: st?.totalTargetsCount ?? 0,
                })}
              </span>
            </button>

            <button
              type="button"
              disabled={syncRoutinesMut.isPending || (!settings?.hevyApiKeyConfigured && !hevyApiKey.trim())}
              onClick={() => syncRoutinesMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 text-xs font-medium text-zinc-300 cursor-pointer"
            >
              <FolderSync className="w-3.5 h-3.5 text-zinc-400" />
              <span>
                {syncRoutinesMut.isPending
                  ? t('hevySettings.publishing')
                  : t('hevySettings.publishRoutines')}
              </span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={
                testAndSyncMut.isPending ||
                (!settings?.hevyApiKeyConfigured && !hevyApiKey.trim())
              }
              onClick={() => testAndSyncMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 text-sky-200 text-xs font-medium cursor-pointer"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${testAndSyncMut.isPending ? 'animate-spin' : ''}`}
              />
              <span>{t('hevySettings.testAndSync')}</span>
            </button>
            <button
              type="submit"
              disabled={saveMut.isPending || !settings}
              className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {t('hevySettings.saveBtn')}
            </button>
          </div>
        </div>

        <p className="text-[11px] text-zinc-500">{t('hevySettings.note')}</p>

        {lastRoutineResult && (
          <div className="rounded-xl bg-zinc-950 border border-zinc-800 px-3 py-2 text-[11px] text-zinc-300 space-y-1">
            <p className="font-medium text-zinc-200">
              {t('hevySettings.routinesSummary', {
                synced: lastRoutineResult.synced,
                skipped: lastRoutineResult.skippedUnmapped,
              })}
            </p>
          </div>
        )}
      </form>

      <HevyMappingModal
        isOpen={mappingModalOpen}
        onClose={() => setMappingModalOpen(false)}
        onChanged={() => {
          void qc.invalidateQueries({ queryKey: ['hevy-status'] });
        }}
      />
    </>
  );
}
