import { useEffect, useRef, useState } from 'react';
import { Bell, BellOff, Monitor, Timer } from 'lucide-react';
import { formatCycleDuration } from '../../../../shared/live-workout.js';
import { useI18n } from '../../../i18n/index.js';
import { useScreenWakeLock } from '../../../lib/useWakeLock.js';

export const REST_ALERT_PRESETS = [0, 60, 90, 120, 180] as const;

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
 * Barra compacta de descanso (cronómetro aislado a 1s) y Screen Wake Lock opcional (#63).
 * Sincroniza `restAlertSec` con el reloj Wear OS a través del borrador live.
 */
export function LiveRestTimerBar({
  anchorCompletedAt,
  restAlertSec,
  onChangeRestAlertSec,
  active,
}: LiveRestTimerBarProps) {
  const { t } = useI18n();
  const wakeLock = useScreenWakeLock(active);
  const [nowSec, setNowSec] = useState(() => Math.floor(Date.now() / 1000));
  const vibratedAnchorRef = useRef<number | null>(null);

  useEffect(() => {
    if (!active || !anchorCompletedAt) return;
    setNowSec(Math.floor(Date.now() / 1000));
    const id = window.setInterval(() => {
      setNowSec(Math.floor(Date.now() / 1000));
    }, 1000);
    return () => window.clearInterval(id);
  }, [active, anchorCompletedAt]);

  const elapsedSec =
    anchorCompletedAt && anchorCompletedAt > 0 ? Math.max(0, nowSec - anchorCompletedAt) : null;
  const isCountdown = restAlertSec > 0 && elapsedSec !== null;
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

  return (
    <div className="flex items-center justify-between gap-2 rounded-xl bg-zinc-900/80 border border-zinc-800/90 px-3 py-1.5 text-xs">
      <div className="flex items-center gap-2 min-w-0 tabular-nums">
        <Timer
          className={`w-3.5 h-3.5 shrink-0 ${
            restDone
              ? 'text-emerald-400 animate-pulse'
              : isCountdown
                ? 'text-amber-400'
                : 'text-zinc-400'
          }`}
        />
        {elapsedSec === null ? (
          <span className="text-zinc-400 truncate">{t('liveRest.idle')}</span>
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
          className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer tabular-nums ${
            restAlertSec > 0
              ? 'bg-amber-500/15 border-amber-500/40 text-amber-200 hover:bg-amber-500/25'
              : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
          }`}
          title={t('liveRest.presetTitle')}
        >
          {restAlertSec > 0 ? (
            <>
              <Bell className="w-3 h-3" />
              <span>{restAlertSec}s</span>
            </>
          ) : (
            <>
              <BellOff className="w-3 h-3" />
              <span>{t('liveRest.off')}</span>
            </>
          )}
        </button>

        {wakeLock.supported && (
          <button
            type="button"
            onClick={wakeLock.toggle}
            aria-pressed={wakeLock.enabled}
            title={wakeLock.enabled ? t('liveRest.wakeOnTitle') : t('liveRest.wakeOffTitle')}
            className={`inline-flex items-center gap-1 px-2 py-1 rounded-lg border text-[11px] font-semibold cursor-pointer ${
              wakeLock.enabled
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                : 'bg-zinc-950 border-zinc-800 text-zinc-400 hover:text-zinc-200'
            }`}
          >
            <Monitor className="w-3 h-3" />
            <span className="hidden sm:inline">{t('liveRest.wakeLabel')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
