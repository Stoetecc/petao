import { useI18n } from '../i18n/index.js';

export interface TimeInputProps {
  value: string;
  onChange: (hhmm: string) => void;
  disabled?: boolean;
  className?: string;
  ariaLabel?: string;
}

function parseHhMm(raw: string): { hour24: number; minute: number } {
  const match = /^(\d{1,2}):(\d{2})/.exec(raw.trim());
  if (!match) return { hour24: 0, minute: 0 };
  const h = Number(match[1]);
  const m = Number(match[2]);
  return {
    hour24: Number.isInteger(h) && h >= 0 && h <= 23 ? h : 0,
    minute: Number.isInteger(m) && m >= 0 && m <= 59 ? m : 0,
  };
}

function toHhMm(hour24: number, minute: number): string {
  const h = Math.min(23, Math.max(0, Math.round(hour24)));
  const m = Math.min(59, Math.max(0, Math.round(minute)));
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

const HOURS_24 = Array.from({ length: 24 }, (_, i) => i);
const HOURS_12 = Array.from({ length: 12 }, (_, i) => i + 1);
const MINUTES_60 = Array.from({ length: 60 }, (_, i) => i);

/**
 * Selector horario independiente del sistema operativo que respeta `timeFormat` (24h | 12h AM/PM)
 * pero siempre lee y emite cadenas canónicas `"HH:MM"` en 24h hacia la API.
 */
export function TimeInput({
  value,
  onChange,
  disabled = false,
  className,
  ariaLabel,
}: TimeInputProps) {
  const { timeFormat, t } = useI18n();
  const { hour24, minute } = parseHhMm(value);

  const selectClass =
    'bg-transparent text-xs text-zinc-100 tabular-nums focus:outline-none disabled:opacity-40 cursor-pointer';

  const wrapperClass =
    className ??
    'w-full h-9 px-2.5 rounded-xl bg-zinc-950 border border-zinc-800 flex items-center gap-1 text-xs text-zinc-100 tabular-nums focus-within:border-zinc-600';

  if (timeFormat === '12h') {
    const isPm = hour24 >= 12;
    const hour12 = hour24 % 12 || 12;

    const emit12h = (nextHour12: number, nextMinute: number, nextPm: boolean) => {
      const converted = nextPm
        ? nextHour12 === 12
          ? 12
          : nextHour12 + 12
        : nextHour12 === 12
          ? 0
          : nextHour12;
      onChange(toHhMm(converted, nextMinute));
    };

    return (
      <div className={wrapperClass} aria-label={ariaLabel}>
        <select
          aria-label={t('timeInput.hourAria')}
          disabled={disabled}
          value={hour12}
          onChange={(e) => emit12h(Number(e.target.value), minute, isPm)}
          className={selectClass}
        >
          {HOURS_12.map((h) => (
            <option key={h} value={h} className="bg-zinc-950 text-zinc-100">
              {h}
            </option>
          ))}
        </select>
        <span className="text-zinc-500">:</span>
        <select
          aria-label={t('timeInput.minuteAria')}
          disabled={disabled}
          value={minute}
          onChange={(e) => emit12h(hour12, Number(e.target.value), isPm)}
          className={selectClass}
        >
          {MINUTES_60.map((m) => (
            <option key={m} value={m} className="bg-zinc-950 text-zinc-100">
              {String(m).padStart(2, '0')}
            </option>
          ))}
        </select>
        <select
          aria-label={t('timeInput.meridiemAria')}
          disabled={disabled}
          value={isPm ? 'PM' : 'AM'}
          onChange={(e) => emit12h(hour12, minute, e.target.value === 'PM')}
          className={`${selectClass} ml-auto font-medium text-zinc-300`}
        >
          <option value="AM" className="bg-zinc-950 text-zinc-100">
            AM
          </option>
          <option value="PM" className="bg-zinc-950 text-zinc-100">
            PM
          </option>
        </select>
      </div>
    );
  }

  return (
    <div className={wrapperClass} aria-label={ariaLabel}>
      <select
        aria-label={t('timeInput.hourAria')}
        disabled={disabled}
        value={hour24}
        onChange={(e) => onChange(toHhMm(Number(e.target.value), minute))}
        className={selectClass}
      >
        {HOURS_24.map((h) => (
          <option key={h} value={h} className="bg-zinc-950 text-zinc-100">
            {String(h).padStart(2, '0')}
          </option>
        ))}
      </select>
      <span className="text-zinc-500">:</span>
      <select
        aria-label={t('timeInput.minuteAria')}
        disabled={disabled}
        value={minute}
        onChange={(e) => onChange(toHhMm(hour24, Number(e.target.value)))}
        className={selectClass}
      >
        {MINUTES_60.map((m) => (
          <option key={m} value={m} className="bg-zinc-950 text-zinc-100">
            {String(m).padStart(2, '0')}
          </option>
        ))}
      </select>
    </div>
  );
}
