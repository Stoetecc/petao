import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { KeyRound, RefreshCw, Watch } from 'lucide-react';
import type { SettingsDTO, WearPairingCodeDTO } from '../../../shared/types.js';
import { useI18n } from '../../i18n/index.js';
import { apiFetch } from '../../lib/api.js';
import { useToast } from '../Toast.js';
import { SettingsSection } from './SettingsSectionPrimitives.js';

interface ExternalApiSettingsSectionProps {
  settings: SettingsDTO | undefined;
}

export function ExternalApiSettingsSection({ settings }: ExternalApiSettingsSectionProps) {
  const { t } = useI18n();
  const toast = useToast();
  const qc = useQueryClient();
  const [generatedExternalToken, setGeneratedExternalToken] = useState<string | null>(null);
  const [pairing, setPairing] = useState<WearPairingCodeDTO | null>(null);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));

  useEffect(() => {
    if (!pairing) return;
    const id = window.setInterval(() => {
      const current = Math.floor(Date.now() / 1000);
      setNowSec(current);
      if (current >= pairing.expiresAt) {
        setPairing(null);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [pairing]);

  const rotateExternalTokenMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; token: string; settings: SettingsDTO }>(
        '/api/settings/external-token/rotate',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      qc.setQueryData(['settings'], res.settings);
      setGeneratedExternalToken(res.token);
      toast.success(t('settings.externalTokenGenerated'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.externalTokenError'));
    },
  });

  const revokeExternalTokenMut = useMutation({
    mutationFn: () =>
      apiFetch<{ ok: boolean; settings: SettingsDTO }>('/api/settings/external-token', {
        method: 'DELETE',
      }),
    onSuccess: (res) => {
      qc.setQueryData(['settings'], res.settings);
      setGeneratedExternalToken(null);
      toast.info(t('settings.externalTokenRevoked'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.externalTokenRevokeError'));
    },
  });

  const wearPairMut = useMutation({
    mutationFn: () =>
      apiFetch<WearPairingCodeDTO & { ok: boolean; settings: SettingsDTO }>(
        '/api/settings/wear-pair',
        { method: 'POST' }
      ),
    onSuccess: (res) => {
      qc.setQueryData(['settings'], res.settings);
      setNowSec(Math.floor(Date.now() / 1000));
      setPairing({
        code: res.code,
        expiresAt: res.expiresAt,
        ttlSeconds: res.ttlSeconds,
      });
      toast.success(t('settings.wearPairGenerated'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : t('settings.wearPairError'));
    },
  });

  const remainingSec = pairing ? Math.max(0, pairing.expiresAt - nowSec) : 0;
  const remainingLabel = `${Math.floor(remainingSec / 60)}:${String(remainingSec % 60).padStart(2, '0')}`;
  const formattedCode = pairing ? `${pairing.code.slice(0, 3)} · ${pairing.code.slice(3)}` : '';

  return (
    <SettingsSection
      icon={KeyRound}
      iconClassName="text-emerald-400"
      title={t('settings.apiSectionTitle')}
      description={t('settings.apiSectionDesc')}
    >
      <div className="max-w-3xl rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-xs font-semibold text-zinc-200">{t('settings.apiTokenLabel')}</p>
            <p className="text-[11px] text-zinc-500 mt-0.5">
              {settings?.externalApiTokenConfigured
                ? t('settings.apiTokenActive', { masked: settings.externalApiTokenMasked })
                : t('settings.apiTokenEmpty')}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {settings?.externalApiTokenConfigured && (
              <button
                type="button"
                disabled={revokeExternalTokenMut.isPending}
                onClick={() => revokeExternalTokenMut.mutate()}
                className="px-3 py-1.5 rounded-xl border border-zinc-700 hover:bg-zinc-800 text-xs text-zinc-300 cursor-pointer"
              >
                {t('settings.revoke')}
              </button>
            )}
            <button
              type="button"
              disabled={rotateExternalTokenMut.isPending}
              onClick={() => rotateExternalTokenMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              {settings?.externalApiTokenConfigured
                ? t('settings.rotateToken')
                : t('settings.generateToken')}
            </button>
          </div>
        </div>

        {generatedExternalToken && (
          <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 p-2.5 text-xs space-y-1">
            <p className="text-emerald-300 font-medium">{t('settings.apiTokenOnceNotice')}</p>
            <code className="block break-all font-mono text-[11px] text-zinc-100 select-all">
              {generatedExternalToken}
            </code>
          </div>
        )}

        {/* Wear OS 6-digit Pairing */}
        <div className="rounded-xl bg-zinc-950/90 border border-zinc-800/90 p-3.5 space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-zinc-200 flex items-center gap-1.5">
                <Watch className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{t('settings.wearPairTitle')}</span>
              </p>
              <p className="text-[11px] text-zinc-500 mt-0.5">{t('settings.wearPairDesc')}</p>
            </div>
            <button
              type="button"
              disabled={wearPairMut.isPending}
              onClick={() => wearPairMut.mutate()}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-zinc-700 text-zinc-100 font-medium text-xs cursor-pointer shrink-0"
            >
              <Watch className="w-3.5 h-3.5 text-emerald-400" />
              <span>{t('settings.wearPairButton')}</span>
            </button>
          </div>

          {pairing && remainingSec > 0 && (
            <div className="rounded-xl bg-emerald-500/10 border border-emerald-500/30 px-3 py-2.5 flex items-center justify-between gap-3">
              <div>
                <p className="text-[11px] text-emerald-300 font-medium">
                  {t('settings.wearPairCodeLabel')}
                </p>
                <p className="text-2xl font-mono font-bold tracking-widest text-zinc-100 tabular-nums mt-0.5 select-all">
                  {formattedCode}
                </p>
              </div>
              <span className="text-xs font-mono px-2 py-1 rounded-lg bg-zinc-950/70 border border-emerald-500/30 text-emerald-200 tabular-nums">
                {t('settings.wearPairExpiresIn', { time: remainingLabel })}
              </span>
            </div>
          )}
        </div>

        <div className="rounded-xl bg-zinc-950 border border-zinc-800/80 p-3 text-[11px] text-zinc-400 space-y-1 font-mono">
          <p className="text-zinc-300 font-sans font-medium mb-1.5">
            {t('settings.apiEndpointsTitle')}
          </p>
          <div>GET /api/v1/summary</div>
          <div>GET /api/v1/workouts?limit=30&offset=0&from=YYYY-MM-DD&to=YYYY-MM-DD</div>
          <div>GET /api/v1/workouts/:id</div>
          <div>GET /api/v1/workouts/:id/telemetry · /gpx · /tcx</div>
          <div>GET /api/v1/health/daily?days=30&from=YYYY-MM-DD&to=YYYY-MM-DD</div>
          <div>GET /api/v1/body-metrics?limit=90</div>
          <div>GET /api/v1/exercises · GET /api/v1/routines</div>
          <div>GET|PUT /api/v1/live-workout · POST /start · POST /finish</div>
        </div>
      </div>
    </SettingsSection>
  );
}
