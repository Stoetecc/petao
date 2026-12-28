import { Link } from 'react-router-dom';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  HeartPulse,
  Plus,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  HealthBiometricVectorDTO,
  HealthTelemetryDTO,
  HealthTelemetryWindowDays,
} from '../../../shared/types.js';
import { formatDateIso } from '../../lib/format.js';
import { TermTooltip } from '../TermTooltip.js';
import { t, useI18n } from '../../i18n/index.js';

const WINDOW_OPTIONS: HealthTelemetryWindowDays[] = [14, 30, 90, 365];

function vectorStatusBadge(status: HealthBiometricVectorDTO['status']): {
  label: string;
  cls: string;
} {
  switch (status) {
    case 'optimal':
      return {
        label: t('health.vec.optimal'),
        cls: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
      };
    case 'watch':
      return {
        label: t('health.vec.watch'),
        cls: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
      };
    case 'alert':
      return {
        label: t('health.vec.alert'),
        cls: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
      };
    case 'normal':
      return {
        label: t('health.vec.normal'),
        cls: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
      };
    default:
      return {
        label: t('health.vec.noData'),
        cls: 'bg-zinc-800 text-zinc-400 border-zinc-700',
      };
  }
}

function vectorTermId(key: HealthBiometricVectorDTO['key']) {
  switch (key) {
    case 'hrv':
      return 'hrv' as const;
    case 'rhr':
      return 'rhr' as const;
    case 'sleep_debt':
      return 'sleep_debt' as const;
    case 'respiratory_rate':
      return 'respiratory_rate' as const;
    case 'skin_temp':
      return 'skin_temp' as const;
    case 'spo2':
      return 'spo2' as const;
    default:
      return null;
  }
}

function formatZScore(z: number | null): string {
  if (z === null) return '—';
  return `z ${z > 0 ? `+${z}` : z}`;
}

export function HealthAutonomicHeader({
  telemetry,
  googleHealthConnected,
  windowDays,
  onChangeWindowDays,
  isSyncing,
  onSyncGoogleHealth,
  showManualForm,
  onToggleManualForm,
}: {
  telemetry: HealthTelemetryDTO;
  googleHealthConnected: boolean;
  windowDays: HealthTelemetryWindowDays;
  onChangeWindowDays: (days: HealthTelemetryWindowDays) => void;
  isSyncing: boolean;
  onSyncGoogleHealth: () => void;
  showManualForm: boolean;
  onToggleManualForm: () => void;
}) {
  useI18n();
  const snap = telemetry.autonomicSnapshot;
  const readiness = snap.readiness;
  const bd = readiness.breakdown;

  const readinessColor =
    readiness.label === 'alta'
      ? 'text-emerald-300 border-emerald-500/35 bg-emerald-500/10'
      : readiness.label === 'normal'
        ? 'text-sky-300 border-sky-500/35 bg-sky-500/10'
        : readiness.label === 'baja'
          ? 'text-rose-300 border-rose-500/35 bg-rose-500/10'
          : 'text-zinc-400 border-zinc-800 bg-zinc-900/60';

  const statePillCls =
    snap.autonomicState === 'supercompensation'
      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
      : snap.autonomicState === 'systemic_strain'
        ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
        : snap.autonomicState === 'sympathetic_load'
          ? 'bg-amber-500/15 text-amber-300 border-amber-500/30'
          : snap.autonomicState === 'balanced'
            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
            : 'bg-zinc-800 text-zinc-400 border-zinc-700';

  return (
    <div className="space-y-4">
      {/* Connection, Window & Actions Bar */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-3.5 sm:p-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 shrink-0">
            <HeartPulse className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-zinc-100">
              {googleHealthConnected ? t('health.ghConnected') : t('health.ghManual')}
            </p>
            <p className="text-xs text-zinc-400">
              {googleHealthConnected
                ? t('health.ghLinkedSub', { date: snap.dateIso ? formatDateIso(snap.dateIso) : t('health.ghNoLogs') })
                : t('health.ghUnlinkedSub')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl bg-zinc-950 border border-zinc-800 p-0.5 text-xs"
            role="group"
            aria-label={t('health.windowAria')}
          >
            {WINDOW_OPTIONS.map((opt) => (
              <button
                key={opt}
                type="button"
                onClick={() => onChangeWindowDays(opt)}
                className={`px-2.5 py-1 rounded-lg tabular-nums cursor-pointer transition-colors ${
                  windowDays === opt
                    ? 'bg-sky-500/20 text-sky-300 border border-sky-500/30 font-semibold'
                    : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
                }`}
              >
                {opt}d
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleManualForm}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs cursor-pointer transition-colors ${
              showManualForm
                ? 'bg-sky-500/20 border-sky-500/40 text-sky-200'
                : 'bg-zinc-950 border-zinc-800 hover:border-zinc-700 text-zinc-200'
            }`}
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{t('health.manualBtn')}</span>
          </button>

          {googleHealthConnected ? (
            <button
              type="button"
              disabled={isSyncing}
              onClick={onSyncGoogleHealth}
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-500 hover:bg-sky-400 disabled:opacity-40 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isSyncing ? 'animate-spin' : ''}`} />
              <span>{t('health.syncBtn')}</span>
            </button>
          ) : (
            <Link
              to="/settings"
              className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-sky-300 text-xs font-semibold"
            >
              {t('health.configureBtn')}
            </Link>
          )}
        </div>
      </section>

      {/* Autonomic Readiness Hero + 6 Biometric Vectors */}
      <section className="rounded-2xl bg-zinc-900/70 border border-zinc-800/80 p-4 sm:p-5 space-y-4">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-stretch">
          {/* Readiness Gauge + Breakdown */}
          <div className="lg:col-span-5 rounded-xl bg-zinc-950/80 border border-zinc-800/90 p-4 flex flex-col justify-between gap-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-zinc-400 font-medium">
                  <TermTooltip termId="readiness">Readiness</TermTooltip> {t('health.readinessAutonomic')}
                </div>
                <div className="text-xs text-zinc-500 mt-0.5">
                  {snap.dateIso ? t('health.readingDate', { date: formatDateIso(snap.dateIso) }) : t('health.noRefDate')}
                </div>
              </div>
              <div
                className={`px-3 py-1.5 rounded-xl border text-center tabular-nums ${readinessColor}`}
              >
                <div className="text-2xl font-bold leading-none">
                  {readiness.score !== null ? readiness.score : '—'}
                </div>
                <div className="text-[10px] uppercase tracking-wider mt-0.5 opacity-85">
                  {readiness.label}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-2 flex-wrap">
                <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md border text-[11px] font-medium ${statePillCls}`}>
                  <Activity className="w-3 h-3" />
                  <span>{snap.autonomicTitle}</span>
                </span>
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">{snap.autonomicSummary}</p>
            </div>

            {/* Mathematical Point Decomposition */}
            <div className="pt-2 border-t border-zinc-800/80 grid grid-cols-5 gap-1.5 text-center tabular-nums">
              <div className="rounded-lg bg-zinc-900/70 px-1.5 py-1.5">
                <div className="text-[10px] text-zinc-500">{t('health.bdBase')}</div>
                <div className="text-xs font-semibold text-zinc-200">{bd.base}</div>
              </div>
              <div className="rounded-lg bg-zinc-900/70 px-1.5 py-1.5">
                <div className="text-[10px] text-zinc-500">
                  <TermTooltip termId="hrv">{t('health.colHrv')}</TermTooltip>
                </div>
                <div
                  className={`text-xs font-semibold ${
                    bd.hrvDeltaPts > 0
                      ? 'text-emerald-300'
                      : bd.hrvDeltaPts < 0
                        ? 'text-rose-300'
                        : 'text-zinc-300'
                  }`}
                >
                  {bd.hrvDeltaPts > 0 ? `+${bd.hrvDeltaPts}` : bd.hrvDeltaPts}
                </div>
              </div>
              <div className="rounded-lg bg-zinc-900/70 px-1.5 py-1.5">
                <div className="text-[10px] text-zinc-500">
                  <TermTooltip termId="rhr">{t('health.colRhr')}</TermTooltip>
                </div>
                <div
                  className={`text-xs font-semibold ${
                    bd.rhrDeltaPts > 0
                      ? 'text-emerald-300'
                      : bd.rhrDeltaPts < 0
                        ? 'text-rose-300'
                        : 'text-zinc-300'
                  }`}
                >
                  {bd.rhrDeltaPts > 0 ? `+${bd.rhrDeltaPts}` : bd.rhrDeltaPts}
                </div>
              </div>
              <div className="rounded-lg bg-zinc-900/70 px-1.5 py-1.5">
                <div className="text-[10px] text-zinc-500">
                  <TermTooltip termId="sleep_debt">{t('health.bdDebt')}</TermTooltip>
                </div>
                <div
                  className={`text-xs font-semibold ${
                    bd.sleepDebtPenaltyPts < 0 ? 'text-amber-300' : 'text-zinc-300'
                  }`}
                >
                  {bd.sleepDebtPenaltyPts}
                </div>
              </div>
              <div className="rounded-lg bg-zinc-900/70 px-1.5 py-1.5">
                <div className="text-[10px] text-zinc-500">
                  <TermTooltip termId="nocturnal_strain">{t('health.bdStrain')}</TermTooltip>
                </div>
                <div
                  className={`text-xs font-semibold ${
                    bd.strainPenaltyPts < 0 ? 'text-rose-300' : 'text-zinc-300'
                  }`}
                >
                  {bd.strainPenaltyPts}
                </div>
              </div>
            </div>
          </div>

          {/* 6 Biometric Vectors vs 30d Baseline ± 1σ */}
          <div className="lg:col-span-7 flex flex-col justify-between gap-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-zinc-200">
                {t('health.vectorTitle')}<TermTooltip termId="baseline_sigma">{t('corridor.baseSigma')}</TermTooltip>)
              </div>
              <div
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ${
                  snap.nocturnalStrain.status === 'alert'
                    ? 'bg-rose-500/15 border-rose-500/35 text-rose-300'
                    : snap.nocturnalStrain.status === 'watch'
                      ? 'bg-amber-500/15 border-amber-500/35 text-amber-300'
                      : 'bg-emerald-500/10 border-emerald-500/25 text-emerald-300'
                }`}
              >
                {snap.nocturnalStrain.status === 'alert' ? (
                  <ShieldAlert className="w-3.5 h-3.5 shrink-0" />
                ) : snap.nocturnalStrain.status === 'watch' ? (
                  <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                )}
                <span>
                  <TermTooltip termId="nocturnal_strain">{t('health.strainTitle')}</TermTooltip>:{' '}
                  {snap.nocturnalStrain.summary}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              {snap.vectors.map((vec) => {
                const badge = vectorStatusBadge(vec.status);
                const termId = vectorTermId(vec.key);
                const clampedZ = vec.zScore !== null ? Math.max(-2.5, Math.min(2.5, vec.zScore)) : null;
                const markerPct = clampedZ !== null ? ((clampedZ + 2.5) / 5) * 100 : null;

                return (
                  <div
                    key={vec.key}
                    className="rounded-xl bg-zinc-950/75 border border-zinc-800/80 p-3 flex flex-col justify-between gap-2 tabular-nums"
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-[11px] text-zinc-400 truncate">
                        {termId ? <TermTooltip termId={termId}>{vec.label}</TermTooltip> : vec.label}
                      </span>
                      <span className={`px-1.5 py-0.5 rounded border text-[10px] ${badge.cls}`}>
                        {badge.label}
                      </span>
                    </div>

                    <div className="flex items-baseline justify-between gap-2">
                      <span className="text-lg font-bold text-zinc-100">
                        {vec.current !== null ? `${vec.current} ${vec.unit}` : '—'}
                      </span>
                      <span className="text-[11px] text-zinc-400 font-mono">
                        {vec.zScore !== null ? (
                          <TermTooltip termId="z_score">{formatZScore(vec.zScore)}</TermTooltip>
                        ) : (
                          '—'
                        )}
                      </span>
                    </div>

                    {/* Z-Score Position Rail [-2.5σ ... +2.5σ] (solo vectores con z-score) */}
                    <div className="space-y-1">
                      {vec.key !== 'skin_temp' && vec.key !== 'sleep_debt' && (
                        <div className="relative h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                          {/* Normal band [-0.75σ .. +0.75σ] = 35% to 65% */}
                          <div
                            className="absolute inset-y-0 bg-sky-500/20"
                            style={{ left: '35%', width: '30%' }}
                          />
                          <div className="absolute inset-y-0 left-1/2 w-px bg-zinc-600" />
                          {markerPct !== null && (
                            <div
                              className={`absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full border border-zinc-950 ${
                                vec.status === 'alert'
                                  ? 'bg-rose-400'
                                  : vec.status === 'watch'
                                    ? 'bg-amber-400'
                                    : vec.status === 'optimal'
                                      ? 'bg-emerald-400'
                                      : 'bg-sky-300'
                              }`}
                              style={{ left: `${markerPct}%` }}
                            />
                          )}
                        </div>
                      )}
                      <div className="text-[10px] text-zinc-500 truncate">
                        {vec.baseline30dMean !== null
                          ? `Base ${vec.baseline30dMean}${vec.baseline30dSd !== null ? ` ± ${vec.baseline30dSd}` : ''} · 7d ${vec.avg7d ?? '—'}`
                          : vec.key === 'sleep_debt'
                            ? t('health.baseGoal', { h: Math.round((telemetry.goals.sleepMinutes / 60) * 10) / 10 })
                            : t('health.noBase30d')}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
