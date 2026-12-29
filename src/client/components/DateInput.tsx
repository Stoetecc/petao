import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
} from 'react';
import { createPortal } from 'react-dom';
import { Calendar, ChevronLeft, ChevronRight } from 'lucide-react';
import { useI18n } from '../i18n/index.js';
import {
  autoFormatDateInput,
  formatDateIso,
  formatIsoDateInMadrid,
  parseDisplayDateToIso,
} from '../lib/format.js';

export interface DateInputProps {
  value: string;
  onChange: (isoDate: string) => void;
  onValidityChange?: (isValid: boolean) => void;
  placeholder?: string;
  className?: string;
  wrapperClassName?: string;
  disabled?: boolean;
  required?: boolean;
  allowClear?: boolean;
  ariaLabel?: string;
}

/** Determina si un cambio de viewport debe cerrar el calendario (p. ej. rotación o resize real) o solo reposicionarlo (teclado virtual móvil). */
export function shouldCloseDatePopoverOnResize(
  initialWidth: number,
  currentWidth: number,
  thresholdPx = 40
): boolean {
  return Math.abs(currentWidth - initialWidth) > thresholdPx;
}

const MONTH_NAMES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const MONTH_NAMES_EN = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

// Siempre orden Lunes -> Domingo para coincidir con `buildCalendarDays`
const WEEKDAY_HEADERS_ES = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const WEEKDAY_HEADERS_EN = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const MIN_YEAR = 1880;
const MAX_YEAR = 2100;
const POPOVER_WIDTH = 272;
const POPOVER_ESTIMATED_HEIGHT = 312;

export function getTodayIso(date: Date = new Date()): string {
  return formatIsoDateInMadrid(date);
}

export function parseIsoParts(iso: string): { year: number; month: number; day: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }
  return { year, month, day };
}

export function buildCalendarDays(viewYear: number, viewMonth: number): Array<{
  iso: string;
  day: number;
  inCurrentMonth: boolean;
}> {
  const firstOfMonth = new Date(Date.UTC(viewYear, viewMonth - 1, 1));
  // Monday = 0 ... Sunday = 6
  const startOffset = (firstOfMonth.getUTCDay() + 6) % 7;
  const cells: Array<{ iso: string; day: number; inCurrentMonth: boolean }> = [];

  for (let i = 0; i < 42; i++) {
    const dt = new Date(Date.UTC(viewYear, viewMonth - 1, 1 - startOffset + i));
    const y = dt.getUTCFullYear();
    const m = dt.getUTCMonth() + 1;
    const d = dt.getUTCDate();
    const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    cells.push({
      iso,
      day: d,
      inCurrentMonth: y === viewYear && m === viewMonth,
    });
  }

  return cells;
}

export function DateInput({
  value,
  onChange,
  onValidityChange,
  placeholder,
  className,
  wrapperClassName,
  disabled = false,
  required = false,
  allowClear = true,
  ariaLabel,
}: DateInputProps) {
  const { locale, dateFormat, t } = useI18n();
  const effectivePlaceholder = placeholder ?? dateFormat;
  const monthNames = locale === 'en' ? MONTH_NAMES_EN : MONTH_NAMES_ES;
  const weekdayHeaders = locale === 'en' ? WEEKDAY_HEADERS_EN : WEEKDAY_HEADERS_ES;

  const inputRef = useRef<HTMLInputElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const onValidityChangeRef = useRef(onValidityChange);
  onValidityChangeRef.current = onValidityChange;

  const [text, setText] = useState<string>(() => (value ? formatDateIso(value, dateFormat) : ''));
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: 0, top: 0 });

  const todayIso = getTodayIso();
  const initialParts = parseIsoParts(value) ?? parseIsoParts(todayIso)!;
  const [viewYear, setViewYear] = useState<number>(initialParts.year);
  const [viewMonth, setViewMonth] = useState<number>(initialParts.month);

  useEffect(() => {
    setText(value ? formatDateIso(value, dateFormat) : '');
  }, [value, dateFormat]);

  const isInvalidText = text.trim() !== '' && parseDisplayDateToIso(text, dateFormat) === null;
  const isEffectiveDateValid = !isInvalidText && (allowClear || text.trim() !== '');

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    if (isInvalidText) {
      el.setCustomValidity(t('dateInput.invalidFormat', { format: dateFormat }));
    } else {
      el.setCustomValidity('');
    }
  }, [isInvalidText, dateFormat, locale]);

  useEffect(() => {
    onValidityChangeRef.current?.(isEffectiveDateValid);
  }, [isEffectiveDateValid]);

  const updatePopoverPosition = () => {
    const anchor = inputRef.current ?? triggerRef.current;
    if (!anchor || typeof window === 'undefined') return;
    const rect = anchor.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const popHeight = popoverRef.current?.offsetHeight || POPOVER_ESTIMATED_HEIGHT;

    let left = rect.left;
    if (left + POPOVER_WIDTH > vw - 8) {
      left = Math.max(8, rect.right - POPOVER_WIDTH);
    }
    if (left < 8) left = 8;

    let top = rect.bottom + 6;
    if (top + popHeight > vh - 8 && rect.top - popHeight - 6 >= 8) {
      top = rect.top - popHeight - 6;
    }
    top = Math.max(8, Math.min(vh - popHeight - 8, top));

    setPos({ left, top });
  };

  useLayoutEffect(() => {
    if (!open) return;
    updatePopoverPosition();
  }, [open, viewYear, viewMonth]);

  useEffect(() => {
    if (!open) return;

    const initialWidth = typeof window !== 'undefined' ? window.innerWidth : 0;

    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (popoverRef.current && target && popoverRef.current.contains(target)) return;
      if (triggerRef.current && target && triggerRef.current.contains(target)) return;
      setOpen(false);
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };

    const handleResize = () => {
      if (shouldCloseDatePopoverOnResize(initialWidth, window.innerWidth)) {
        setOpen(false);
        return;
      }
      updatePopoverPosition();
    };

    const handleViewportChange = () => {
      updatePopoverPosition();
    };

    window.addEventListener('pointerdown', handlePointerDown, true);
    window.addEventListener('keydown', handleKeyDown, true);
    window.addEventListener('resize', handleResize);
    window.visualViewport?.addEventListener('resize', handleViewportChange);
    window.visualViewport?.addEventListener('scroll', handleViewportChange);

    return () => {
      window.removeEventListener('pointerdown', handlePointerDown, true);
      window.removeEventListener('keydown', handleKeyDown, true);
      window.removeEventListener('resize', handleResize);
      window.visualViewport?.removeEventListener('resize', handleViewportChange);
      window.visualViewport?.removeEventListener('scroll', handleViewportChange);
    };
  }, [open]);

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = MAX_YEAR; y >= MIN_YEAR; y--) {
      years.push(y);
    }
    return years;
  }, []);

  const calendarCells = useMemo(
    () => buildCalendarDays(viewYear, viewMonth),
    [viewYear, viewMonth]
  );

  const handleTextChange = (e: ChangeEvent<HTMLInputElement>) => {
    const nextText = autoFormatDateInput(text, e.target.value, dateFormat);
    setText(nextText);

    if (nextText.trim() === '') {
      if (allowClear) {
        onChange('');
      }
      return;
    }

    const parsed = parseDisplayDateToIso(nextText, dateFormat);
    if (parsed) {
      onChange(parsed);
    }
  };

  const handleBlur = () => {
    if (text.trim() === '') {
      if (!allowClear && value) {
        setText(formatDateIso(value, dateFormat));
      }
      return;
    }
    const parsed = parseDisplayDateToIso(text, dateFormat);
    if (parsed) {
      setText(formatDateIso(parsed, dateFormat));
      if (parsed !== value) onChange(parsed);
    }
  };

  const handleToggleCalendar = () => {
    if (disabled) return;
    if (!open) {
      const activeParts =
        parseIsoParts(parseDisplayDateToIso(text, dateFormat) ?? value) ??
        parseIsoParts(todayIso)!;
      setViewYear(activeParts.year);
      setViewMonth(activeParts.month);
    }
    setOpen((prev) => !prev);
  };

  const shiftMonth = (delta: number) => {
    const dt = new Date(Date.UTC(viewYear, viewMonth - 1 + delta, 1));
    const nextY = Math.max(MIN_YEAR, Math.min(MAX_YEAR, dt.getUTCFullYear()));
    const nextM = dt.getUTCMonth() + 1;
    setViewYear(nextY);
    setViewMonth(nextM);
  };

  const selectIsoDate = (iso: string) => {
    setText(iso ? formatDateIso(iso, dateFormat) : '');
    onChange(iso);
    setOpen(false);
  };

  const baseInputClass =
    className ??
    'w-full px-3 py-2 rounded-xl bg-zinc-900 border border-zinc-800 text-xs tabular-nums focus:outline-none focus:border-amber-500/60';

  const portalTarget =
    typeof document !== 'undefined'
      ? ((inputRef.current ?? triggerRef.current)?.closest('dialog') ?? document.body)
      : null;

  return (
    <div className={`relative ${wrapperClassName ?? 'w-full'}`}>
      <input
        ref={inputRef}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        disabled={disabled}
        required={required}
        aria-label={ariaLabel}
        value={text}
        onChange={handleTextChange}
        onBlur={handleBlur}
        placeholder={effectivePlaceholder}
        className={`${baseInputClass} pr-10 ${isInvalidText ? 'border-rose-500/60 focus:border-rose-500' : ''}`}
      />
      <button
        ref={triggerRef}
        type="button"
        disabled={disabled}
        onClick={handleToggleCalendar}
        aria-label={t('dateInput.openCalendar')}
        className="absolute right-0.5 top-1/2 -translate-y-1/2 h-10 w-10 inline-flex items-center justify-center rounded-lg text-zinc-400 hover:text-amber-400 disabled:opacity-40 cursor-pointer touch-manipulation"
      >
        <Calendar className="w-4 h-4" />
      </button>

      {open &&
        portalTarget &&
        createPortal(
          <div
            ref={popoverRef}
            style={{ left: `${pos.left}px`, top: `${pos.top}px`, width: `${POPOVER_WIDTH}px` }}
            className="fixed z-[70] rounded-2xl bg-zinc-950 border border-zinc-800 shadow-2xl shadow-black/70 p-3 select-none"
          >
            <div className="flex items-center justify-between gap-1.5 mb-2.5">
              <button
                type="button"
                onClick={() => shiftMonth(-1)}
                aria-label={t('dateInput.prevMonth')}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>

              <div className="flex items-center gap-1.5">
                <span className="text-xs font-semibold text-zinc-100">
                  {monthNames[viewMonth - 1]}
                </span>
                <select
                  aria-label={t('dateInput.yearAria')}
                  value={viewYear}
                  onChange={(e) => setViewYear(Number(e.target.value))}
                  className="px-1.5 py-0.5 rounded-md bg-zinc-900 border border-zinc-800 text-xs text-zinc-200 tabular-nums focus:outline-none focus:border-amber-500/60"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                onClick={() => shiftMonth(1)}
                aria-label={t('dateInput.nextMonth')}
                className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 cursor-pointer"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-7 gap-0.5 text-center mb-1">
              {weekdayHeaders.map((wd) => (
                <span key={wd} className="text-[10px] font-medium text-zinc-500 py-1">
                  {wd}
                </span>
              ))}
            </div>

            <div className="grid grid-cols-7 gap-0.5 text-center">
              {calendarCells.map((cell) => {
                const isSelected = value === cell.iso;
                const isToday = todayIso === cell.iso;
                return (
                  <button
                    key={cell.iso}
                    type="button"
                    onClick={() => selectIsoDate(cell.iso)}
                    className={`h-8 rounded-lg text-xs tabular-nums transition-colors cursor-pointer ${
                      isSelected
                        ? 'bg-amber-500 text-zinc-950 font-semibold'
                        : isToday
                          ? 'bg-zinc-800 text-amber-300 border border-amber-500/40 font-medium'
                          : cell.inCurrentMonth
                            ? 'text-zinc-200 hover:bg-zinc-800/80'
                            : 'text-zinc-600 hover:bg-zinc-900'
                    }`}
                  >
                    {cell.day}
                  </button>
                );
              })}
            </div>

            <div className="flex items-center justify-between gap-2 pt-2.5 mt-2 border-t border-zinc-800/80">
              <button
                type="button"
                onClick={() => selectIsoDate(todayIso)}
                className="px-2.5 py-1 rounded-lg bg-zinc-900 hover:bg-zinc-800 border border-zinc-800 text-[11px] text-amber-300 font-medium cursor-pointer"
              >
                {t('dateInput.today')}
              </button>
              {allowClear && value ? (
                <button
                  type="button"
                  onClick={() => selectIsoDate('')}
                  className="px-2.5 py-1 rounded-lg text-[11px] text-zinc-400 hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                >
                  {t('dateInput.clear')}
                </button>
              ) : (
                <span className="text-[10px] text-zinc-500">{dateFormat}</span>
              )}
            </div>
          </div>,
          portalTarget
        )}
    </div>
  );
}
