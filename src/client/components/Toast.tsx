import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';

export type ToastKind = 'success' | 'info' | 'error';

interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  success: (message: string) => void;
  info: (message: string) => void;
  error: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

const MAX_VISIBLE_TOASTS = 2;
const DURATIONS_MS: Record<ToastKind, number> = {
  success: 2200,
  info: 2200,
  error: 3200,
};

const TOAST_STYLES: Record<
  ToastKind,
  { container: string; iconClass: string; Icon: typeof CheckCircle2 }
> = {
  success: {
    container: 'bg-zinc-900/95 border-emerald-500/40 text-emerald-200 shadow-emerald-950/30',
    iconClass: 'text-emerald-400',
    Icon: CheckCircle2,
  },
  info: {
    container: 'bg-zinc-900/95 border-amber-500/40 text-amber-200 shadow-amber-950/30',
    iconClass: 'text-amber-400',
    Icon: Info,
  },
  error: {
    container: 'bg-zinc-900/95 border-rose-500/45 text-rose-200 shadow-rose-950/30',
    iconClass: 'text-rose-400',
    Icon: AlertCircle,
  },
};

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextIdRef = useRef(1);
  const timersRef = useRef<Map<number, number>>(new Map());
  const containerRef = useRef<HTMLDivElement | null>(null);

  const dismiss = useCallback((id: number) => {
    const timer = timersRef.current.get(id);
    if (timer !== undefined) {
      window.clearTimeout(timer);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (kind: ToastKind, message: string) => {
      const clean = message.trim();
      if (!clean) return;
      const id = nextIdRef.current++;

      setToasts((prev) => {
        const next = [...prev, { id, kind, message: clean }];
        if (next.length > MAX_VISIBLE_TOASTS) {
          const evicted = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
          for (const item of evicted) {
            const oldTimer = timersRef.current.get(item.id);
            if (oldTimer !== undefined) {
              window.clearTimeout(oldTimer);
              timersRef.current.delete(item.id);
            }
          }
          return next.slice(-MAX_VISIBLE_TOASTS);
        }
        return next;
      });

      const timer = window.setTimeout(() => {
        timersRef.current.delete(id);
        setToasts((prev) => prev.filter((t) => t.id !== id));
      }, DURATIONS_MS[kind]);
      timersRef.current.set(id, timer);
    },
    []
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      for (const timer of timers.values()) {
        window.clearTimeout(timer);
      }
      timers.clear();
    };
  }, []);

  useLayoutEffect(() => {
    const el = containerRef.current;
    if (!el || toasts.length === 0) return;
    if (typeof el.showPopover !== 'function') return;
    try {
      // Re-promover al tope del top layer para quedar siempre por encima de <dialog> activos
      if (el.matches(':popover-open')) {
        el.hidePopover();
      }
      el.showPopover();
    } catch {
      // Ignorar si el elemento ya no está conectado o cambia durante el render
    }
  }, [toasts]);

  const api = useMemo<ToastApi>(
    () => ({
      success: (message: string) => push('success', message),
      info: (message: string) => push('info', message),
      error: (message: string) => push('error', message),
    }),
    [push]
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      {toasts.length > 0 && (
        <div
          ref={containerRef}
          aria-live="polite"
          {...({ popover: 'manual' } as Record<string, string>)}
          className="fixed m-0 p-0 border-0 bg-transparent overflow-visible inset-auto top-[calc(0.875rem+env(safe-area-inset-top))] right-3.5 sm:top-4 sm:right-5 z-[80] flex flex-col items-end gap-1.5 pointer-events-none max-w-[calc(100vw-1.75rem)]"
        >
          {toasts.map((item) => {
            const meta = TOAST_STYLES[item.kind];
            const Icon = meta.Icon;
            return (
              <button
                key={item.id}
                type="button"
                role="status"
                aria-label={`${item.message}`}
                onClick={() => dismiss(item.id)}
                className={`pointer-events-auto text-left max-w-xs sm:max-w-sm px-3 py-1.5 rounded-xl border text-xs font-medium shadow-lg backdrop-blur-md flex items-center gap-2 cursor-pointer transition-all ${meta.container}`}
              >
                <Icon className={`w-3.5 h-3.5 shrink-0 ${meta.iconClass}`} />
                <span className="leading-snug">{item.message}</span>
                <X className="w-3 h-3 shrink-0 opacity-60 hover:opacity-100" />
              </button>
            );
          })}
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast debe usarse dentro de ToastProvider');
  }
  return ctx;
}
