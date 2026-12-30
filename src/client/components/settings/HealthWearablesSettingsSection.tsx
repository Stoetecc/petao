import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Activity,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  HeartPulse,
  RefreshCw,
  Unlink,
  Webhook,
} from 'lucide-react';
import type { SettingsDTO, SyncStatusDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { apiFetch } from '../../lib/api.js';
import { formatRelativeTime } from '../../lib/format.js';
import { useToast } from '../Toast.js';
import { ProgressBar, SettingsSection, StatusPill } from './SettingsSectionPrimitives.js';

interface HealthWearablesSettingsSectionProps {
  settings: SettingsDTO | undefined;
  isSavingSettings: boolean;
  onSaveSettings: (payload: Record<string, unknown>, onSuccess?: () => void) => void;
}

export function HealthWearablesSettingsSection({
  settings,
  isSavingSettings,
  onSaveSettings,
}: HealthWearablesSettingsSectionProps) {
  const { locale, t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();

  const [ghClientId, setGhClientId] = useState('');
  const [ghClientSecret, setGhClientSecret] = useState('');
  const [ghRedirectUri, setGhRedirectUri] = useState('');
  const [ghDirty, setGhDirty] = useState(false);
  const [ghCodeOrUrl, setGhCodeOrUrl] = useState('');
  const [ghShowGuide, setGhShowGuide] = useState(false);
  const [confirmGhFullBackfill, setConfirmGhFullBackfill] = useState(false);
  const [generatedWebhookToken, setGeneratedWebhookToken] = useState<string | null>(null);

  useEffect(() => {
    if (!settings || ghDirty) return;
    setGhClientId(settings.googleHealthClientId);
    setGhRedirectUri(settings.googleHealthRedirectUri);
  }, [settings, ghDirty]);

  const syncQ = useQuery({
    queryKey: ['sync-status'],
    queryFn: () => apiFetch<SyncStatusDTO>('/api/sync/status'),
    enabled: Boolean(settings?.healthModuleEnabled),
    refetchInterval: (q) => (q.state.data?.googleHealth.status === 'running' ? 2000 : false),
  });

  const triggerSyncMut = useMutation({
    mutationFn: ({ endpoint, body }: { endpoint: string; body?: Record<string, unknown> }) =>
      apiFetch(endpoint, {
        method: 'POST',
        body: body ? JSON.stringify(body) : undefined,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['sync-status'] });
    },
  });

  const ghAuthUrlMut = useMutation({
    mutationFn: () =>
      apiFetch<{ url: string; redirectUri: string }>('/api/settings/google-health/auth-url', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      window.open(res.url, '_blank', 'noopener,noreferrer');
      toast.info(t('settings.ghAuthHint'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.ghAuthUrlError'));
    },
  });

  const ghExchangeMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; settings: SettingsDTO }>('/api/settings/google-health/exchange-code', {
        method: 'POST',
        body: JSON.stringify({ codeOrUrl: ghCodeOrUrl.trim() }),
      }),
    onSuccess: (res) => {
      qc.setQueryData(['settings'], res.settings);
      setGhCodeOrUrl('');
      toast.success(t('settings.ghLinked'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.ghLinkError'));
    },
  });

  const ghDisconnectMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; settings: SettingsDTO }>('/api/settings/google-health/disconnect', {
        method: 'POST',
      }),
    onSuccess: (res) => {
      qc.setQueryData(['settings'], res.settings);
      toast.info(t('settings.ghUnlinked'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.ghUnlinkError'));
    },
  });

  const rotateWebhookMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; token: string; settings: SettingsDTO }>(
        '/api/settings/health-webhook/rotate',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      qc.setQueryData(['settings'], res.settings);
      setGeneratedWebhookToken(res.token);
      toast.success(t('settings.webhookGenerated'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.webhookError'));
    },
  });

  const handleSaveGoogleHealth = (e: FormEvent) => {
    e.preventDefault();
    if (!settings) return;
    const payload: Record<string, unknown> = {
      googleHealthClientId: ghClientId.trim(),
      googleHealthRedirectUri: ghRedirectUri.trim(),
    };
    if (ghClientSecret.trim()) {
      payload.googleHealthClientSecret = ghClientSecret.trim();
    }
    onSaveSettings(payload, () => {
      setGhDirty(false);
      setGhClientSecret('');
    });
  };

  const startSyncWithToast = (
    endpoint: string,
    startedMessage: string,
    errorFallback: string,
    body?: Record<string, unknown>
  ) => {
    triggerSyncMut.mutate(
      { endpoint, body },
      {
        onSuccess: () => toast.info(startedMessage),
        onError: (err) => toast.error(err instanceof Error ? err.message : errorFallback),
      }
    );
  };

  const sync = syncQ.data;
  const healthModuleEnabled = settings?.healthModuleEnabled ?? false;

  return (
      <SettingsSection
        id="google-health"
        icon={HeartPulse}
        iconClassName="text-sky-400"
        title={t('settings.ghSectionTitle')}
        description={t('settings.ghSectionDesc')}
        meta={healthModuleEnabled ? t('settings.ghMetaActive') : t('settings.ghMetaDisabled')}
      >
        <div className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 space-y-2">
          <label className="flex items-center justify-between gap-3 cursor-pointer">
            <div>
              <span className="text-xs font-semibold text-zinc-100 block">
                {t('settings.healthModuleToggle')}
              </span>
              <span className="text-[11px] text-zinc-400">{t('settings.healthModuleHint')}</span>
            </div>
            <input
              type="checkbox"
              checked={healthModuleEnabled}
              disabled={!settings || isSavingSettings}
              onChange={(e) => {
                onSaveSettings({ healthModuleEnabled: e.target.checked });
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-sky-500 h-4 w-4 shrink-0"
            />
          </label>

          <label className="flex items-center justify-between gap-3 pt-2 border-t border-zinc-800/80 cursor-pointer">
            <div>
              <span className="text-xs font-semibold text-zinc-100 block">
                {t('settings.cadenceTimerToggle')}
              </span>
              <span className="text-[11px] text-zinc-400">{t('settings.cadenceTimerHint')}</span>
            </div>
            <input
              type="checkbox"
              checked={settings?.workoutCadenceTimerEnabled ?? true}
              disabled={!settings || isSavingSettings}
              onChange={(e) => {
                onSaveSettings({ workoutCadenceTimerEnabled: e.target.checked });
              }}
              className="rounded border-zinc-700 bg-zinc-950 accent-emerald-500 h-4 w-4 shrink-0"
            />
          </label>
          {settings && !healthModuleEnabled && (
            <p className="text-[11px] text-zinc-500 pt-1 border-t border-zinc-800/80">
              {t('settings.healthModuleOffNote')}
            </p>
          )}
        </div>

        {healthModuleEnabled && (
          <>
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          <div className="rounded-xl bg-zinc-950/80 border border-zinc-800/80 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-semibold text-zinc-200">
                {t('settings.syncStatusTitle')}
              </span>
              <StatusPill status={sync?.googleHealth.status ?? 'idle'} />
            </div>
            <p className="text-xs text-zinc-400 min-h-[2rem]">
              {sync?.googleHealth.message || t('settings.syncIdleMessage')}
            </p>
            {sync?.googleHealth.status === 'running' && sync.googleHealth.total ? (
              <ProgressBar processed={sync.googleHealth.processed} total={sync.googleHealth.total} />
            ) : null}
            {confirmGhFullBackfill && (
              <div className="rounded-lg bg-zinc-900/90 border border-sky-500/40 p-2.5 space-y-2">
                <p className="text-xs text-zinc-300">{t('settings.ghFullBackfillConfirm')}</p>
                <div className="flex flex-wrap justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmGhFullBackfill(false)}
                    className="px-2.5 py-1 rounded-lg border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
                  >
                    {t('settings.cancel')}
                  </button>
                  <button
                    type="button"
                    disabled={triggerSyncMut.isPending}
                    onClick={() => {
                      setConfirmGhFullBackfill(false);
                      startSyncWithToast(
                        '/api/sync/google-health',
                        t('settings.ghFullBackfillStarted'),
                        t('settings.ghFullBackfillError'),
                        { mode: 'full' }
                      );
                    }}
                    className="px-2.5 py-1 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
                  >
                    {t('settings.confirmAll')}
                  </button>
                </div>
              </div>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] text-zinc-500">
                {sync?.googleHealth.finishedAt
                  ? t('settings.ghLastSync', { time: formatRelativeTime(sync.googleHealth.finishedAt, locale) })
                  : ''}
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={sync?.googleHealth.status === 'running' || triggerSyncMut.isPending}
                  title={t('settings.ghSinceLastTitle')}
                  onClick={() => {
                    setConfirmGhFullBackfill(false);
                    startSyncWithToast(
                      '/api/sync/google-health',
                      t('settings.ghSinceLastStarted'),
                      t('settings.ghSinceLastError'),
                      { mode: 'since_last' }
                    );
                  }}
                  className="px-3 py-1.5 rounded-lg bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
                >
                  {t('settings.ghSinceLastBtn')}
                </button>
                <button
                  type="button"
                  disabled={sync?.googleHealth.status === 'running' || triggerSyncMut.isPending}
                  onClick={() => {
                    setConfirmGhFullBackfill(false);
                    startSyncWithToast(
                      '/api/sync/google-health',
                      t('settings.gh14dStarted'),
                      t('settings.gh14dError'),
                      { days: 14 }
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
                >
                  14d
                </button>
                <button
                  type="button"
                  disabled={sync?.googleHealth.status === 'running' || triggerSyncMut.isPending}
                  onClick={() => {
                    setConfirmGhFullBackfill(false);
                    startSyncWithToast(
                      '/api/sync/google-health',
                      t('settings.gh365dStarted'),
                      t('settings.gh365dError'),
                      { days: 365 }
                    );
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-zinc-700 hover:bg-zinc-800 disabled:opacity-40 text-xs text-zinc-200 cursor-pointer"
                >
                  365d
                </button>
                <button
                  type="button"
                  disabled={sync?.googleHealth.status === 'running' || triggerSyncMut.isPending}
                  onClick={() => setConfirmGhFullBackfill(true)}
                  className="px-2.5 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-40 text-xs font-medium text-sky-200 cursor-pointer"
                >
                  {t('settings.ghAllBtn')}
                </button>
              </div>
            </div>
          </div>
        </div>

        <div className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold flex items-center gap-2">
              <HeartPulse className="w-4 h-4 text-sky-400" />
              {t('settings.ghOauthTitle')}
            </h3>
            {settings?.googleHealthConnected ? (
              <span className="text-[11px] text-emerald-400 inline-flex items-center gap-1">
                <CheckCircle2 className="w-3 h-3" /> {t('settings.ghConnected')}
              </span>
            ) : (
              <span className="text-[11px] text-zinc-500">{t('settings.ghDisconnected')}</span>
            )}
          </div>

          <form onSubmit={handleSaveGoogleHealth} className="space-y-3">
            <div>
              <label htmlFor="gh-client-id" className="block text-xs text-zinc-400 mb-1">OAuth Client ID</label>
              <input
                id="gh-client-id"
                type="text"
                value={ghClientId}
                onChange={(e) => {
                  setGhDirty(true);
                  setGhClientId(e.target.value);
                }}
                placeholder="xxxx.apps.googleusercontent.com"
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs focus:outline-none focus:border-sky-500/60"
              />
            </div>

            <div>
              <label htmlFor="gh-client-secret" className="block text-xs text-zinc-400 mb-1">
                OAuth Client Secret{' '}
                {settings?.googleHealthClientSecretConfigured
                  ? t('settings.ghSecretSaved', { masked: settings.googleHealthClientSecretMasked })
                  : ''}
              </label>
              <input
                id="gh-client-secret"
                type="password"
                value={ghClientSecret}
                onChange={(e) => setGhClientSecret(e.target.value)}
                placeholder={
                  settings?.googleHealthClientSecretConfigured
                    ? '••••••••••••'
                    : t('settings.ghSecretPlaceholder')
                }
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs focus:outline-none focus:border-sky-500/60"
              />
            </div>

            <div>
              <label htmlFor="gh-redirect-uri" className="block text-xs text-zinc-400 mb-1">{t('settings.ghRedirectUri')}</label>
              <input
                id="gh-redirect-uri"
                type="url"
                value={ghRedirectUri}
                onChange={(e) => {
                  setGhDirty(true);
                  setGhRedirectUri(e.target.value);
                }}
                className="w-full px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs font-mono text-zinc-300"
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setGhShowGuide(!ghShowGuide)}
                className="text-[11px] text-zinc-400 hover:text-zinc-200 underline underline-offset-4 cursor-pointer"
              >
                {ghShowGuide ? t('settings.ghHideGuide') : t('settings.ghShowGuide')}
              </button>
              <button
                type="submit"
                disabled={isSavingSettings || !settings}
                className="px-3.5 py-2 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-50 disabled:cursor-not-allowed text-zinc-950 font-semibold text-xs cursor-pointer"
              >
                {t('settings.ghSaveCreds')}
              </button>
            </div>
          </form>

          {ghShowGuide && (
            <ol className="rounded-xl bg-zinc-950 border border-zinc-800 p-3 text-[11px] text-zinc-400 space-y-1.5 list-decimal list-inside">
              <li>{t('settings.ghGuide1')}</li>
              <li>{t('settings.ghGuide2')}</li>
              <li>{t('settings.ghGuide3', { uri: ghRedirectUri })}</li>
              <li>{t('settings.ghGuide4')}</li>
            </ol>
          )}

          <div className="pt-3 border-t border-zinc-800/80 space-y-2.5">
            {settings?.googleHealthConnected && (() => {
              const scopes = settings.googleHealthGrantedScopes ?? [];
              const hasActivity = scopes.some((s) => s.includes('activity_and_fitness.readonly'));
              const hasSleep = scopes.some((s) => s.includes('sleep.readonly'));
              const hasMetrics = scopes.some((s) => s.includes('health_metrics_and_measurements.readonly'));
              const hasLocation = scopes.some((s) => s.includes('location.readonly'));
              const chips = [
                { label: t('settings.ghScopeActivity'), ok: hasActivity },
                { label: t('settings.ghScopeSleep'), ok: hasSleep },
                { label: t('settings.ghScopeMetrics'), ok: hasMetrics },
                { label: t('settings.ghScopeLocation'), ok: hasLocation },
              ];
              return (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                    <span className="text-zinc-500">{t('settings.ghActiveScopes')}</span>
                    {chips.map((c) => (
                      <span
                        key={c.label}
                        className={`px-2 py-0.5 rounded-full border ${
                          c.ok
                            ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-300'
                            : 'bg-amber-500/10 border-amber-500/30 text-amber-300'
                        }`}
                      >
                        {c.ok ? `✓ ${c.label}` : t('settings.ghScopeMissing', { label: c.label })}
                      </span>
                    ))}
                  </div>
                  {!hasLocation && (
                    <div className="rounded-xl bg-amber-500/10 border border-amber-500/35 px-3 py-2 text-[11px] text-amber-100 leading-relaxed">
                      {t('settings.ghGpsPending')}
                    </div>
                  )}
                </div>
              );
            })()}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={ghAuthUrlMut.isPending || !settings?.googleHealthClientId}
                onClick={() => ghAuthUrlMut.mutate()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 hover:bg-sky-500/25 disabled:opacity-40 text-sky-200 text-xs font-medium cursor-pointer"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>{t('settings.ghAuthorizeBtn')}</span>
              </button>
              {settings?.googleHealthConnected && (
                <button
                  type="button"
                  onClick={() => ghDisconnectMut.mutate()}
                  className="px-3 py-1.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
                >
                  {t('settings.ghDisconnectBtn')}
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-2">
              <input
                type="text"
                value={ghCodeOrUrl}
                onChange={(e) => setGhCodeOrUrl(e.target.value)}
                placeholder={t('settings.ghCodePlaceholder')}
                aria-label={t('settings.ghCodePlaceholder')}
                className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-zinc-950 border border-zinc-800 text-xs text-zinc-200"
              />
              <button
                type="button"
                disabled={!ghCodeOrUrl.trim() || ghExchangeMut.isPending}
                onClick={() => ghExchangeMut.mutate()}
                className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
              >
                {t('settings.ghLinkBtn')}
              </button>
            </div>
          </div>

          <div className="pt-3 border-t border-zinc-800/80 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                  <Activity className="w-3.5 h-3.5 text-emerald-400" />
                  {t('settings.webhookTitle')} (<code className="text-zinc-400">POST /api/webhooks/health</code>)
                </p>
                <p className="text-[11px] text-zinc-500">
                  {settings?.healthWebhookTokenConfigured
                    ? t('settings.webhookActive', { masked: settings.healthWebhookTokenMasked })
                    : t('settings.webhookOptional')}
                </p>
              </div>
              <button
                type="button"
                disabled={rotateWebhookMut.isPending}
                onClick={() => rotateWebhookMut.mutate()}
                className="px-3 py-1.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-200 cursor-pointer"
              >
                {settings?.healthWebhookTokenConfigured
                  ? t('settings.rotateToken')
                  : t('settings.generateToken')}
              </button>
            </div>
            {generatedWebhookToken && (
              <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-xs space-y-1">
                <p className="text-emerald-300 font-medium">{t('settings.webhookOnceNotice')}</p>
                <code className="block break-all font-mono text-[11px] text-zinc-100 select-all">
                  {generatedWebhookToken}
                </code>
              </div>
            )}
          </div>
        </div>
          </>
        )}
      </SettingsSection>
  );
}
