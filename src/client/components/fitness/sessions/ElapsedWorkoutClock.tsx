import { useActiveWorkoutClock } from '../../../lib/active-workout-store.js';
import { formatElapsedSeconds } from '../../../lib/fitness-constants.js';

export interface ElapsedWorkoutClockProps {
  startedAt: number;
  frozenDurationMinutes?: number | null;
  prefix?: string;
  className?: string;
}

/**
 * Componente hoja que aísla el intervalo de 1 s del cronómetro de sesión activa
 * para no re-renderizar toda la página ni los formularios de series cada segundo.
 */
export function ElapsedWorkoutClock({
  startedAt,
  frozenDurationMinutes,
  prefix = '',
  className = 'tabular-nums',
}: ElapsedWorkoutClockProps) {
  const isFrozen = typeof frozenDurationMinutes === 'number' && frozenDurationMinutes > 0;
  const nowSec = useActiveWorkoutClock(!isFrozen);
  const label = isFrozen
    ? `${frozenDurationMinutes} min`
    : formatElapsedSeconds(Math.max(0, nowSec - startedAt));

  return (
    <span className={className}>
      {prefix}
      {label}
    </span>
  );
}
