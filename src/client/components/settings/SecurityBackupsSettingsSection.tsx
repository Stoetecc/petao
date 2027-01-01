import { useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DatabaseBackup, Download, Lock, LogOut, RotateCcw, ShieldCheck, Upload } from 'lucide-react';
import type { BackupFileDTO, SettingsDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { apiFetch } from '../../lib/api.js';
import { invalidateSwApiDataCache } from '../../lib/coach-recovery.js';
import { resetFitnessViewPreferencesState } from '../fitness/useFitnessOverview.js';
import { formatBytes, formatRelativeTime } from '../../lib/format.js';
import { useToast } from '../Toast.js';
import { SettingsSection } from './SettingsSectionPrimitives.js';

interface SecurityBackupsSettingsSectionProps {
  settings: SettingsDTO | undefined;
}

export function SecurityBackupsSettingsSection({ settings }: SecurityBackupsSettingsSectionProps) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const backupsQ = useQuery({
    queryKey: ['backups'],
    queryFn: () => apiFetch<{ items: BackupFileDTO[] }>('/api/backups'),
  });

  const createBackupMut = useMutation({
    mutationFn: () => apiFetch<BackupFileDTO>('/api/backups', { method: 'POST' }),
    onSuccess: (b) => {
      void qc.invalidateQueries({ queryKey: ['backups'] });
      toast.success(t('settings.backupCreated', { filename: b.filename }));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.backupError'));
    },
  });

  const restoreMut = useMutation({
    mutationFn: (filename: string) =>
      apiFetch<{ restoredFrom: string; safetyBackup: BackupFileDTO }>(
        `/api/backups/${encodeURIComponent(filename)}/restore`,
        { method: 'POST' }
      ),
    onSuccess: async (res) => {
      await invalidateSwApiDataCache();
      await qc.invalidateQueries();
      toast.success(
        t('settings.restoreSuccess', {
          filename: res.restoredFrom,
          safety: res.safetyBackup.filename,
        })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.restoreError'));
    },
  });

  const restoreUploadMut = useMutation({
    mutationFn: async (file: File) => {
      const formData = new FormData();
      formData.append('file', file);
      const res = await fetch('/api/backups/restore', {
        method: 'POST',
        body: formData,
        credentials: 'same-origin',
      });
      const json = (await res.json().catch(() => ({}))) as {
        error?: string;
        restoredFrom?: string;
        safetyBackup?: BackupFileDTO;
      };
      if (!res.ok) {
        throw new Error(json.error || t('settings.restoreError'));
      }
      return json;
    },
    onSuccess: async (res) => {
      await invalidateSwApiDataCache();
      await qc.invalidateQueries();
      toast.success(
        t('settings.restoreSuccess', {
          filename: res.restoredFrom ?? 'upload.db',
          safety: res.safetyBackup?.filename ?? '',
        })
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.restoreError'));
    },
  });

  const handleRestoreBackup = (filename: string) => {
    if (!window.confirm(t('settings.restoreConfirm', { filename }))) return;
    restoreMut.mutate(filename);
  };

  const handleRestoreFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!window.confirm(t('settings.restoreConfirm', { filename: file.name }))) return;
    restoreUploadMut.mutate(file);
  };

  const changePwdMut = useMutation({
    mutationFn: () =>
      apiFetch('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ currentPassword, newPassword }),
      }),
    onSuccess: () => {
      setCurrentPassword('');
      setNewPassword('');
      toast.success(t('settings.passwordUpdated'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.passwordError'));
    },
  });

  const handleChangePassword = (e: FormEvent) => {
    e.preventDefault();
    changePwdMut.mutate();
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('layout.logoutError'));
      return;
    }
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
      }
    } catch {
      // Ignorar si no hay Service Worker activo
    }
    resetFitnessViewPreferencesState();
    qc.clear();
    void qc.invalidateQueries({ queryKey: ['auth-status'] });
  };

  return (
      <SettingsSection
        icon={ShieldCheck}
        iconClassName="text-zinc-300"
        title={t('settings.securitySectionTitle')}
        description={t('settings.securitySectionDesc')}
        meta={t('settings.securityMeta')}
      >
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5 items-start">
          <form
            onSubmit={handleChangePassword}
            className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4"
          >
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <Lock className="w-4 h-4 text-zinc-300" />
              {t('settings.changePwdTitle', { username: settings?.username ?? 'admin' })}
            </h3>

            <div>
              <label htmlFor="settings-current-password" className="block text-xs text-zinc-400 mb-1">
                {t('settings.currentPwd')}
              </label>
              <input
                id="settings-current-password"
                name="current-password"
                type="password"
                required
                autoComplete="current-password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs"
              />
            </div>

            <div>
              <label htmlFor="settings-new-password" className="block text-xs text-zinc-400 mb-1">
                {t('settings.newPwdMin')}
              </label>
              <input
                id="settings-new-password"
                name="new-password"
                type="password"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <button
                type="button"
                onClick={() => void handleLogout()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 text-rose-200 text-xs font-medium cursor-pointer"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>{t('layout.logout')}</span>
              </button>
              <button
                type="submit"
                disabled={changePwdMut.isPending}
                className="px-4 py-2 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs font-medium cursor-pointer"
              >
                {t('settings.updatePwd')}
              </button>
            </div>
          </form>

          <div className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-semibold flex items-center gap-2">
                  <DatabaseBackup className="w-4 h-4 text-emerald-400" />
                  {t('settings.backupsTitle')}
                </h3>
                <p className="text-[11px] text-zinc-500">{t('settings.backupsRetention')}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <input
                  ref={restoreInputRef}
                  type="file"
                  accept=".db,.sqlite,.sqlite3"
                  className="hidden"
                  onChange={handleRestoreFileChange}
                />
                <button
                  type="button"
                  disabled={restoreUploadMut.isPending || restoreMut.isPending}
                  onClick={() => restoreInputRef.current?.click()}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200 text-xs cursor-pointer disabled:opacity-50"
                >
                  <Upload className="w-3 h-3" />
                  <span>{t('settings.restoreUpload')}</span>
                </button>
                <button
                  type="button"
                  disabled={createBackupMut.isPending}
                  onClick={() => createBackupMut.mutate()}
                  className="px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
                >
                  {t('settings.createBackup')}
                </button>
              </div>
            </div>

            <div className="space-y-1.5 max-h-56 overflow-y-auto">
              {(backupsQ.data?.items ?? []).length === 0 ? (
                <p className="text-xs text-zinc-500 py-4 text-center">{t('settings.noBackups')}</p>
              ) : (
                (backupsQ.data?.items ?? []).map((b) => (
                  <div
                    key={b.filename}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-zinc-950/70 border border-zinc-800/70 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-mono text-zinc-200 truncate">{b.filename}</p>
                      <p className="text-[11px] text-zinc-500">
                        {formatBytes(b.sizeBytes)} · {formatRelativeTime(b.createdAt, locale)}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={restoreMut.isPending || restoreUploadMut.isPending}
                        onClick={() => handleRestoreBackup(b.filename)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-amber-500/35 bg-amber-500/10 hover:bg-amber-500/20 text-amber-200 cursor-pointer disabled:opacity-50"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>{t('settings.restore')}</span>
                      </button>
                      <a
                        href={`/api/backups/${encodeURIComponent(b.filename)}`}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200"
                      >
                        <Download className="w-3 h-3" />
                        {t('settings.download')}
                      </a>
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="pt-3 border-t border-zinc-800/80 space-y-2">
              <p className="text-[11px] font-medium text-zinc-400">
                {t('settings.exportPortableTitle')}
              </p>
              <div className="flex flex-wrap gap-1.5 text-[11px]">
                <a
                  href="/api/backups/export?format=json"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-200 font-medium"
                >
                  <Download className="w-3 h-3" />
                  <span>{t('settings.exportJson')}</span>
                </a>
                <a
                  href="/api/backups/export?format=csv&scope=workouts"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200"
                >
                  <Download className="w-3 h-3" />
                  <span>{t('settings.exportCsvWorkouts')}</span>
                </a>
                <a
                  href="/api/backups/export?format=csv&scope=body"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200"
                >
                  <Download className="w-3 h-3" />
                  <span>{t('settings.exportCsvBody')}</span>
                </a>
                <a
                  href="/api/backups/export?format=csv&scope=checkins"
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-zinc-200"
                >
                  <Download className="w-3 h-3" />
                  <span>{t('settings.exportCsvCheckins')}</span>
                </a>
                {settings?.healthModuleEnabled && (
                  <a
                    href="/api/backups/export?format=csv&scope=health"
                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-sky-500/35 bg-sky-500/10 hover:bg-sky-500/20 text-sky-200"
                  >
                    <Download className="w-3 h-3" />
                    <span>{t('settings.exportCsvHealth')}</span>
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      </SettingsSection>
  );
}
