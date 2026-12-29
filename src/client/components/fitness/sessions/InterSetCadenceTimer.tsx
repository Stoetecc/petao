import { Timer } from 'lucide-react';
import { useI18n } from '../../../i18n/index.js';
import { useSharedClockSec } from '../../../lib/active-workout-store.js';
import { CADENCE_MAX_CYCLE_SEC, formatCycleDuration } from '../../../lib/active-workout.js';

export interface InterSetCadenceTimerProps {
  anchorCompletedAt: number | null;
  itemLabel: string;
  accent?: 'emerald' | 'amber';
}

/**
 * Componente hoja conectado al reloj compartido de 1s del cronómetro automático entre checks verdes.
 * Mientras el usuario descansa mide tiempo transcurrido desde el último check; si supera
 * 15 min pasa a estado neutro "En pausa".
 */
export function InterSetCadenceTimer({
  anchorCompletedAt,
  itemLabel,
  accent = 'emerald',
}: InterSetCadenceTimerProps) {
  const { locale } = useI18n();
  const enabled = anchorCompletedAt !== null && anchorCompletedAt > 0;
  const nowSec = useSharedClockSec(enabled);

  if (!enabled || anchorCompletedAt === null) return null;

  const elapsed = Math.max(0, nowSec - anchorCompletedAt);
  const isPaused = elapsed > CADENCE_MAX_CYCLE_SEC;

  const toneCls = isPaused
    ? 'bg-zinc-900 text-zinc-400 border-zinc-700/80'
    : accent === 'amber'
      ? 'bg-amber-500/10 text-amber-200 border-amber-500/30'
      : 'bg-sky-500/10 text-sky-200 border-sky-500/30';

  const title =
    locale === 'en'
      ? `Time since your last completed ${itemLabel} (rest in progress; checking the next one logs a cycle)`
      : `Tiempo desde tu última ${itemLabel} marcada (descanso en curso; al marcar la siguiente se registra como ciclo)`;
  const pausedLabel = locale === 'en' ? 'Paused (>15m)' : 'En pausa (>15m)';

  return (
    <span
      title={title}
      className={`inline-flex items-center gap-1 text-[11px] font-mono px-2 py-1 rounded-lg border tabular-nums shrink-0 ${toneCls}`}
    >
      <Timer className="w-3 h-3 shrink-0 opacity-85" />
      <span>{isPaused ? pausedLabel : formatCycleDuration(elapsed)}</span>
    </span>
  );
}
