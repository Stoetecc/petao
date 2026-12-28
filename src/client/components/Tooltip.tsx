import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';

export interface TooltipProps {
  title?: string;
  content: ReactNode;
  children: ReactNode;
  className?: string;
}

const EDGE_MARGIN = 12;
const GAP = 8;

/**
 * Tooltip flotante accesible para controles e iconos interactivos.
 * Se posiciona automáticamente por encima del disparador (con fallback inferior)
 * y permanece contenido dentro del viewport.
 */
export function Tooltip({ title, content, children, className }: TooltipProps) {
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);

  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  const updatePosition = useCallback(() => {
    const trigger = triggerRef.current;
    const pop = popoverRef.current;
    if (!trigger || !pop) return;

    const tr = trigger.getBoundingClientRect();
    const pr = pop.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    let top = tr.top - pr.height - GAP;
    if (top < EDGE_MARGIN) {
      const belowTop = tr.bottom + GAP;
      if (belowTop + pr.height <= vh - EDGE_MARGIN || belowTop < vh - tr.top) {
        top = Math.min(belowTop, vh - pr.height - EDGE_MARGIN);
      }
      top = Math.max(EDGE_MARGIN, top);
    }

    const centeredLeft = tr.left + tr.width / 2 - pr.width / 2;
    const maxLeft = Math.max(EDGE_MARGIN, vw - pr.width - EDGE_MARGIN);
    const left = Math.max(EDGE_MARGIN, Math.min(centeredLeft, maxLeft));

    setPos({ left: Math.round(left), top: Math.round(top) });
  }, []);

  useLayoutEffect(() => {
    if (!open) return;
    const pop = popoverRef.current;
    if (pop && typeof pop.showPopover === 'function') {
      try {
        if (!pop.matches(':popover-open')) {
          pop.showPopover();
        }
      } catch {
        // Fallback a posicionamiento fijo
      }
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setOpen(false);
      }
    };

    const onScrollOrResize = () => {
      updatePosition();
    };

    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, updatePosition]);

  const portalTarget =
    typeof document !== 'undefined'
      ? (triggerRef.current?.closest('dialog') ?? document.body)
      : null;

  return (
    <>
      <span
        ref={triggerRef}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onClick={() => setOpen(false)}
        className={`inline-flex ${className ?? ''}`}
      >
        {children}
      </span>

      {open &&
        portalTarget &&
        createPortal(
          <div
            ref={popoverRef}
            id={tooltipId}
            role="tooltip"
            {...({ popover: 'manual' } as Record<string, string>)}
            style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
            className="fixed m-0 right-auto bottom-auto z-[75] w-64 max-w-[calc(100vw-24px)] rounded-xl bg-zinc-950/95 backdrop-blur-md border border-zinc-700/90 shadow-2xl shadow-black/70 px-3 py-2 text-left text-zinc-200 term-tooltip-pop pointer-events-none"
          >
            {title && (
              <div className="text-xs font-semibold text-zinc-100 leading-snug mb-1">
                {title}
              </div>
            )}
            <p className="text-[11px] text-zinc-300 leading-relaxed">{content}</p>
          </div>,
          portalTarget
        )}
    </>
  );
}
