import {
  Fragment,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { createPortal } from 'react-dom';
import { useI18n } from '../i18n/index.js';
import {
  getLoadedGlossaryEntry,
  loadEnglishGlossary,
  tokenizeGlossaryText,
  type GlossaryTermId,
} from '../lib/glossary.js';

export interface TermTooltipProps {
  termId: GlossaryTermId;
  children: ReactNode;
  className?: string;
}

const EDGE_MARGIN = 12;
const GAP = 8;

export function TermTooltip({ termId, children, className }: TermTooltipProps) {
  const { locale, t } = useI18n();
  const [, setEnReady] = useState(0);
  useEffect(() => {
    if (locale !== 'en') return;
    let active = true;
    void loadEnglishGlossary().then(() => {
      if (active) setEnReady((n) => n + 1);
    });
    return () => {
      active = false;
    };
  }, [locale]);
  const entry = getLoadedGlossaryEntry(termId, locale);
  const tooltipId = useId();
  const triggerRef = useRef<HTMLSpanElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const closeTimerRef = useRef<number | null>(null);

  const [open, setOpen] = useState(false);
  const [pinned, setPinned] = useState(false);
  const [pos, setPos] = useState<{ left: number; top: number }>({ left: -9999, top: -9999 });

  const clearCloseTimer = useCallback(() => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  const scheduleClose = useCallback(() => {
    clearCloseTimer();
    closeTimerRef.current = window.setTimeout(() => {
      setOpen(false);
      setPinned(false);
    }, 120);
  }, [clearCloseTimer]);

  useEffect(() => {
    return () => clearCloseTimer();
  }, [clearCloseTimer]);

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
        // Fallback a posicionamiento fijo si showPopover falla
      }
    }
    updatePosition();
  }, [open, updatePosition]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target) || popoverRef.current?.contains(target)) {
        return;
      }
      clearCloseTimer();
      setOpen(false);
      setPinned(false);
    };

    const onKeyDown = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        clearCloseTimer();
        setOpen(false);
        setPinned(false);
      }
    };

    const onScrollOrResize = () => {
      updatePosition();
    };

    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('scroll', onScrollOrResize, true);
    window.addEventListener('resize', onScrollOrResize);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('scroll', onScrollOrResize, true);
      window.removeEventListener('resize', onScrollOrResize);
    };
  }, [open, clearCloseTimer, updatePosition]);

  const handleMouseEnter = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const handleMouseLeave = () => {
    if (!pinned) {
      scheduleClose();
    }
  };

  const handleClick = (e: MouseEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    e.preventDefault();
    clearCloseTimer();
    if (open && pinned) {
      setPinned(false);
      setOpen(false);
    } else {
      setPinned(true);
      setOpen(true);
    }
  };

  const handleFocus = () => {
    clearCloseTimer();
    setOpen(true);
  };

  const handleBlur = () => {
    if (!pinned) {
      scheduleClose();
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLSpanElement>) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      e.stopPropagation();
      clearCloseTimer();
      if (open && pinned) {
        setPinned(false);
        setOpen(false);
      } else {
        setPinned(true);
        setOpen(true);
      }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      clearCloseTimer();
      setPinned(false);
      setOpen(false);
    }
  };

  const portalTarget =
    typeof document !== 'undefined'
      ? (triggerRef.current?.closest('dialog') ?? document.body)
      : null;

  return (
    <>
      <span
        ref={triggerRef}
        role="button"
        tabIndex={0}
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onMouseEnter={handleMouseEnter}
        onMouseLeave={handleMouseLeave}
        onClick={handleClick}
        onFocus={handleFocus}
        onBlur={handleBlur}
        onKeyDown={handleKeyDown}
        className={`inline underline decoration-dotted decoration-zinc-400/75 hover:decoration-violet-300 underline-offset-[3px] decoration-[1.5px] cursor-help transition-colors focus:outline-none focus-visible:ring-1 focus-visible:ring-violet-400/70 rounded-xs ${className ?? ''}`}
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
            onMouseEnter={clearCloseTimer}
            onMouseLeave={() => {
              if (!pinned) scheduleClose();
            }}
            onClick={(e) => e.stopPropagation()}
            style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
            className="fixed m-0 right-auto bottom-auto z-[75] w-72 max-w-[calc(100vw-24px)] rounded-xl bg-zinc-950/95 backdrop-blur-md border border-zinc-700/90 shadow-2xl shadow-black/70 p-3 text-left text-zinc-200 term-tooltip-pop"
          >
            <div className="flex items-start justify-between gap-2 mb-1.5">
              <span className="text-xs font-semibold text-zinc-100 leading-snug">
                {entry.title}
              </span>
              <span className="px-1.5 py-0.5 rounded bg-violet-500/20 border border-violet-500/30 text-[10px] font-medium text-violet-200 shrink-0">
                {entry.category}
              </span>
            </div>
            <p className="text-[11px] text-zinc-300 leading-relaxed">{entry.description}</p>
            {entry.howToRead && (
              <div className="mt-2 pt-2 border-t border-zinc-800/90 text-[10px] text-zinc-400 leading-relaxed">
                <span className="font-semibold text-zinc-300">{t('glossary.howToRead')} </span>
                {entry.howToRead}
              </div>
            )}
          </div>,
          portalTarget
        )}
    </>
  );
}

export function AnnotatedText({
  text,
  onlyFirstPerTerm = true,
  excludeIds,
  seenTerms,
}: {
  text: string;
  onlyFirstPerTerm?: boolean;
  excludeIds?: GlossaryTermId[];
  seenTerms?: Set<GlossaryTermId>;
}) {
  const segments = tokenizeGlossaryText(text, {
    onlyFirstPerTerm,
    excludeIds,
    seenTerms,
  });

  return (
    <>
      {segments.map((seg, idx) =>
        seg.type === 'term' ? (
          <TermTooltip key={idx} termId={seg.termId}>
            {seg.text}
          </TermTooltip>
        ) : (
          <Fragment key={idx}>{seg.text}</Fragment>
        )
      )}
    </>
  );
}
