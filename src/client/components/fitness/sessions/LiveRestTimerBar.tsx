import { useEffect, useRef } from 'react';
import { Bell, BellOff, Monitor, Timer } from 'lucide-react';
import { CADENCE_MAX_CYCLE_SEC, formatCycleDuration } from '../../../../shared/live-workout.js';
import { useI18n } from '../../../i18n/index.js';
import { useSharedClockSec } from '../../../lib/active-workout-store.js';
import { useScreenWakeLock } from '../../../lib/useWakeLock.js';

export const REST_ALERT_PRESETS = [0, 60, 90, 120, 180, 240] as const;

export function nextRestAlertPreset(current: number): number {
  const idx = REST_ALERT_PRESETS.indexOf(current as (typeof REST_ALERT_PRESETS)[number]);
  if (idx === -1) return 120;
  return REST_ALERT_PRESETS[(idx + 1) % REST_ALERT_PRESETS.length]!;
}

interface LiveRestTimerBarProps {
  anchorCompletedAt: number | null;
  restAlertSec: number;
  onChangeRestAlertSec: (nextSec: number) => void;
  active: boolean;
}

/**
 * Barra compacta de descanso (conectada al reloj compartido de 1s) y Screen Wake Lock opcional (#63).
 * Sincroniza `restAlertSec` con el reloj Wear OS a través del borrador live.
 */
export function LiveRestTimerBar({
  anchorCompletedAt,
  restAlertSec,
  onChangeRestAlertSec,
  active,
}: LiveRestTimerBarProps) {
  const { t, locale } = useI18n();
  const wakeLock = useScreenWakeLock(active);
  const ticking = active && anchorCompletedAt !== null && anchorCompletedAt > 0;
  const nowSec = useSharedClockSec(ticking);
  const vibratedAnchorRef = useRef<number | null>(null);

  const elapsedSec =
    anchorCompletedAt && anchorCompletedAt > 0 ? Math.max(0, nowSec - anchorCompletedAt) : null;
  const isPausedLong = elapsedSec !== null && elapsedSec > CADENCE_MAX_CYCLE_SEC;
  const isCountdown = restAlertSec > 0 && elapsedSec !== null && !isPausedLong;
  const remainingSec = isCountdown ? Math.max(0, restAlertSec - elapsedSec) : null;
  const restDone = isCountdown && remainingSec === 0;

  useEffect(() => {
    if (
      restDone &&
      anchorCompletedAt &&
      vibratedAnchorRef.current !== anchorCompletedAt &&
      typeof navigator !== 'undefined' &&
      typeof navigator.vibrate === 'function'
    ) {
      vibratedAnchorRef.current = anchorCompletedAt;
      try {
        navigator.vibrate([80, 60, 120]);
      } catch {
        // Ignorar si la vibración no está permitida
      }
    }
  }, [restDone, anchorCompletedAt]);

  if (!active) return null;

  const presetAria =
    restAlertSec > 0
      ? `${t('liveRest.presetTitle')}: ${restAlertSec}s`
      : `${t('liveRest.presetTitle')}: ${t('liveRest.off')}`;
  const wakeAria = wakeLock.enabled ? t('liveRest.wakeOnTitle') : t('liveRest.wakeOffTitle');
  const pausedLabel = locale === 'en' ? 'Paused (>15m)' : 'En pausa (>15m)';

  return (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-900/80 border border-zinc-800/90 px-3 py-1.5 text-xs">
      <div className="flex items-center gap-2 min-w-0 tabular-nums">
        <Timer
          className={`w-3.5 h-3.5 shrink-0 ${
            isPausedLong
              ? 'text-zinc-500'
              : restDone
                ? 'text-emerald-400 animate-pulse'
                : isCountdown
                  ? 'text-amber-400'
                  : 'text-zinc-400'
          }`}
        />
        {elapsedSec === null ? (
          <span className="text-zinc-400 truncate">{t('liveRest.idle')}</span>
        ) : isPausedLong ? (
          <span className="text-zinc-400 truncate">{pausedLabel}</span>
        ) : isCountdown ? (
          <span
            className={`font-bold truncate ${
              restDone ? 'text-emerald-300' : 'text-amber-200'
            }`}
          >
            {restDone
              ? `${t('liveRest.done')} (+${formatCycleDuration(elapsedSec - restAlertSec)})`
              : `${t('liveRest.remaining', { time: formatCycleDuration(remainingSec ?? 0) })}`}
          </span>
        ) : (
          <span className="font-semibold text-zinc-200 truncate">
            {t('liveRest.elapsed', { time: formatCycleDuration(elapsedSec) })}
          </span>
        )}
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={() => onChangeRestAlertSec(nextRestAlertPreset(restAlertSec))}
          aria-label={presetAria}
          className={`inline-flex items-center justify-center gap-1 min-h-10 min-w-10 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer tabular-nums ${
            restAlertSec > 0
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
              : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
          title={t('liveRest.presetTitle')}
        >
          {restAlertSec > 0 ? (
            <>
              <Bell className="w-3.5 h-3.5" />
              <span>{restAlertSec}s</span>
            </>
          ) : (
            <>
              <BellOff className="w-3.5 h-3.5" />
              <span>{t('liveRest.off')}</span>
            </>
          )}
        </button>

        {wakeLock.supported && (
          <button
            type="button"
            onClick={wakeLock.toggle}
            aria-label={wakeAria}
            aria-pressed={wakeLock.enabled}
            title={wakeAria}
            className={`inline-flex items-center justify-center gap-1 min-h-10 min-w-10 px-2.5 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              wakeLock.enabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Monitor className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">{t('liveRest.wakeLabel')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
