import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { AnnualWrappedResponseDTO, AnnualWrappedStatusDTO } from '../../shared/types.js';
import { apiFetch } from '../lib/api.js';
import { renderWrappedPosterBlob } from '../components/wrapped/WrappedPosterCanvas.js';
import { SLIDE_GLOW, buildWrappedSlides } from '../components/wrapped/wrapped-slides.js';
import { useToast } from '../components/Toast.js';
import { useI18n } from '../i18n/index.js';

export function WrappedPage() {
  const { year: rawYearParam } = useParams<{ year?: string }>();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  const { t: tr, locale } = useI18n();

  const statusQ = useQuery({
    queryKey: ['wrapped-status'],
    queryFn: () => apiFetch<AnnualWrappedStatusDTO>('/api/wrapped'),
  });

  const targetYear = useMemo(() => {
    if (rawYearParam && /^\d{4}$/.test(rawYearParam)) {
      return Number(rawYearParam);
    }
    const status = statusQ.data;
    if (!status) return new Date().getFullYear();
    return status.bannerTargetYear ?? status.availableYears[0] ?? status.currentYear;
  }, [rawYearParam, statusQ.data]);

  const wrappedQ = useQuery({
    queryKey: ['wrapped-year', targetYear],
    queryFn: () => apiFetch<AnnualWrappedResponseDTO>(`/api/wrapped/${targetYear}?useLlm=1`),
    enabled:
      (Boolean(rawYearParam && /^\d{4}$/.test(rawYearParam)) ||
        statusQ.isSuccess ||
        statusQ.isError) &&
      Number.isInteger(targetYear) &&
      targetYear >= 2000,
  });

  const regenMut = useMutation({
    mutationFn: () =>
      apiFetch<AnnualWrappedResponseDTO>(`/api/wrapped/${targetYear}/generate`, {
        method: 'POST',
        body: JSON.stringify({ useLlm: true }),
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['wrapped-year', targetYear], updated);
      void qc.invalidateQueries({ queryKey: ['wrapped-status'] });
      toast.success(tr('wrapped.toastUpdated', { year: targetYear }));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : tr('wrapped.toastRegenError'));
    },
  });

  const rerollMut = useMutation({
    mutationFn: () =>
      apiFetch<AnnualWrappedResponseDTO>(`/api/wrapped/${targetYear}/reroll-character`, {
        method: 'POST',
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['wrapped-year', targetYear], updated);
      toast.success(tr('wrapped.toastRerollOk'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : tr('wrapped.toastRerollError'));
    },
  });

  const [slideIdx, setSlideIdx] = useState(0);
  const [manualPaused, setManualPaused] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);

  const progressBarFillRef = useRef<HTMLDivElement | null>(null);
  const progressElapsedRef = useRef(0);
  const pointerRef = useRef<{
    x: number;
    y: number;
    time: number;
    width: number;
    left: number;
  } | null>(null);

  const isPaused = manualPaused || isHolding;

  useEffect(() => {
    setSlideIdx(0);
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
  }, [targetYear]);

  useEffect(() => {
    const payload = wrappedQ.data?.payload;
    if (!payload) {
      setPosterBlob(null);
      setPosterUrl(null);
      return;
    }
    let cancelled = false;
    let objectUrl: string | null = null;
    void renderWrappedPosterBlob(payload, locale)
      .then((blob) => {
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setPosterBlob(blob);
        setPosterUrl(objectUrl);
      })
      .catch(() => {
        if (!cancelled) {
          setPosterBlob(null);
          setPosterUrl(null);
        }
      });
    return () => {
      cancelled = true;
      setPosterBlob(null);
      setPosterUrl(null);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [wrappedQ.data?.payload, locale]);

  const handleDownloadPoster = useCallback(() => {
    if (!posterUrl) return;
    const a = document.createElement('a');
    a.href = posterUrl;
    a.download = `petao-wrapped-${targetYear}.png`;
    a.click();
  }, [posterUrl, targetYear]);

  const handleSharePoster = useCallback(async () => {
    if (!posterBlob) {
      handleDownloadPoster();
      return;
    }
    const file = new File([posterBlob], `petao-wrapped-${targetYear}.png`, { type: 'image/png' });
    if (navigator.share && navigator.canShare?.({ files: [file] })) {
      try {
        await navigator.share({
          title: `Petao Wrapped ${targetYear}`,
          files: [file],
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') return;
        // Fallback descarga si falla share por otro motivo
      }
    }
    handleDownloadPoster();
  }, [posterBlob, handleDownloadPoster, targetYear]);

  const slides = useMemo(() => {
    if (!wrappedQ.data?.payload) return [];
    return buildWrappedSlides(
      wrappedQ.data.payload,
      posterUrl,
      handleDownloadPoster,
      () => void handleSharePoster(),
      () => rerollMut.mutate(),
      rerollMut.isPending,
      locale
    );
  }, [
    wrappedQ.data?.payload,
    posterUrl,
    handleDownloadPoster,
    handleSharePoster,
    rerollMut.mutate,
    rerollMut.isPending,
    locale,
  ]);

  const safeIdx = Math.min(slideIdx, Math.max(0, slides.length - 1));
  const currentSlide = slides[safeIdx] ?? null;
  const effectivePaused =
    isPaused || currentSlide?.id === 'character' || rerollMut.isPending || regenMut.isPending;

  const goPrev = useCallback(() => {
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
    setSlideIdx((i) => Math.max(0, Math.min(i, Math.max(0, slides.length - 1)) - 1));
  }, [slides.length]);

  const goNext = useCallback(() => {
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
    setSlideIdx((i) => Math.min(Math.max(0, slides.length - 1), i + 1));
  }, [slides.length]);

  useEffect(() => {
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
  }, [safeIdx]);

  useEffect(() => {
    if (effectivePaused || slides.length === 0 || safeIdx >= slides.length - 1) return;
    const STORY_DURATION_MS = 9000;
    let lastTick = performance.now();
    let rafId = 0;

    const tick = (now: number) => {
      const dt = now - lastTick;
      lastTick = now;
      progressElapsedRef.current += dt;
      const ratio = Math.min(1, progressElapsedRef.current / STORY_DURATION_MS);
      if (progressBarFillRef.current) {
        progressBarFillRef.current.style.transform = `scaleX(${ratio})`;
      }
      if (ratio >= 1) {
        progressElapsedRef.current = 0;
        if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
        setSlideIdx((i) => Math.min(slides.length - 1, i + 1));
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [effectivePaused, safeIdx, slides.length]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === ' ') {
        if (tag && ['BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'A'].includes(tag)) return;
        e.preventDefault();
        setManualPaused((p) => !p);
      } else if (e.key === 'Escape') {
        navigate('/');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev, navigate]);

  const availableYears = useMemo(() => {
    const base = statusQ.data?.availableYears ?? [targetYear];
    return base.includes(targetYear) ? base : [...base, targetYear].sort((a, b) => b - a);
  }, [statusQ.data?.availableYears, targetYear]);

  return (
    <div
      className={`min-h-screen bg-gradient-to-b ${
        currentSlide ? SLIDE_GLOW[currentSlide.accent] : 'from-zinc-900 to-zinc-950'
      } text-zinc-100 flex flex-col items-center justify-between px-4 py-4 sm:py-6 select-none`}
    >
      <div className="w-full max-w-md space-y-3 z-10">
        {/* Progress bars */}
        <div className="flex gap-1.5">
          {slides.map((s, idx) => {
            const isActive = idx === safeIdx && safeIdx < slides.length - 1;
            const isComplete = idx < safeIdx || (idx === safeIdx && safeIdx === slides.length - 1);
            return (
              <button
                key={s.id}
                type="button"
                aria-label={tr('wrapped.goToCardAria', { n: idx + 1 })}
                onClick={() => {
                  progressElapsedRef.current = 0;
                  if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
                  setSlideIdx(idx);
                }}
                className="flex-1 h-1.5 rounded-full bg-zinc-800 overflow-hidden cursor-pointer"
              >
                <div
                  ref={isActive ? progressBarFillRef : undefined}
                  className="h-full w-full rounded-full bg-white origin-left"
                  style={{ transform: `scaleX(${isComplete ? 1 : 0})` }}
                />
              </button>
            );
          })}
        </div>

        {/* Top bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <select
              value={targetYear}
              onChange={(e) => navigate(`/wrapped/${e.target.value}`)}
              aria-label={tr('wrapped.selectYearAria')}
              className="px-2.5 py-1 rounded-lg bg-zinc-900/90 border border-zinc-800 text-xs font-semibold text-zinc-100"
            >
              {availableYears.map((yr) => (
                <option key={yr} value={yr}>
                  {yr}
                </option>
              ))}
            </select>
            {wrappedQ.data?.isPreview && (
              <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-amber-500/20 border border-amber-500/40 text-amber-200">
                {tr('wrapped.previewBadge')}
              </span>
            )}
            {currentSlide && (
              <span className="text-xs text-zinc-400 truncate">{currentSlide.kicker}</span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => regenMut.mutate()}
              disabled={regenMut.isPending || rerollMut.isPending}
              title={tr('wrapped.recalcTitle')}
              className="p-1.5 rounded-lg bg-zinc-900/80 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${regenMut.isPending ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={() => setManualPaused((p) => !p)}
              aria-label={manualPaused ? tr('wrapped.resume') : tr('wrapped.pause')}
              className="p-1.5 rounded-lg bg-zinc-900/80 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
            >
              {manualPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
            </button>
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label={tr('wrapped.closeAria')}
              className="p-1.5 rounded-lg bg-zinc-900/80 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main story canvas */}
      <div
        className="w-full max-w-md flex-1 flex items-center justify-center py-4 relative touch-pan-y"
        onPointerDown={(e) => {
          const target = e.target as HTMLElement | null;
          if (target?.closest('button, a, select, input, [role="button"]')) return;
          const rect = e.currentTarget.getBoundingClientRect();
          pointerRef.current = {
            x: e.clientX,
            y: e.clientY,
            time: performance.now(),
            width: rect.width,
            left: rect.left,
          };
          setIsHolding(true);
        }}
        onPointerUp={(e) => {
          setIsHolding(false);
          const start = pointerRef.current;
          pointerRef.current = null;
          if (!start) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          const dt = performance.now() - start.time;
          if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) goNext();
            else goPrev();
          } else if (dt < 220 && Math.hypot(dx, dy) < 15) {
            const relX = (e.clientX - start.left) / Math.max(1, start.width);
            if (relX < 0.3) goPrev();
            else goNext();
          }
        }}
        onPointerCancel={() => {
          setIsHolding(false);
          pointerRef.current = null;
        }}
        onPointerLeave={() => {
          setIsHolding(false);
          pointerRef.current = null;
        }}
      >
        {wrappedQ.isError ? (
          <div className="w-full rounded-3xl bg-zinc-950/85 border border-red-500/35 p-6 text-center space-y-4">
            <AlertTriangle className="w-7 h-7 text-red-400 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-semibold text-white">
                {tr('wrapped.loadErrorTitle', { year: targetYear })}
              </p>
              <p className="text-xs text-zinc-400">
                {wrappedQ.error instanceof Error
                  ? wrappedQ.error.message
                  : tr('queue.noConnection')}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void wrappedQ.refetch()}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>{tr('routes.retry')}</span>
            </button>
          </div>
        ) : wrappedQ.isLoading || !currentSlide ? (
          <div className="text-center space-y-2 text-zinc-400 text-xs">
            <Sparkles className="w-6 h-6 text-emerald-400 mx-auto animate-pulse" />
            <p>{tr('wrapped.preparing', { year: targetYear })}</p>
          </div>
        ) : (
          <div className="w-full rounded-3xl bg-zinc-950/75 backdrop-blur-md border border-zinc-800/80 p-5 sm:p-6 shadow-2xl">
            {currentSlide.render()}
          </div>
        )}
      </div>

      {/* Bottom nav */}
      <div className="w-full max-w-md flex items-center justify-between text-xs text-zinc-400">
        <button
          type="button"
          onClick={goPrev}
          disabled={safeIdx === 0}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-zinc-900/80 border border-zinc-800 disabled:opacity-30 text-zinc-200 cursor-pointer"
        >
          <ChevronLeft className="w-4 h-4" />
          <span>{tr('wrapped.prev')}</span>
        </button>
        <span className="tabular-nums">
          {slides.length > 0 ? `${safeIdx + 1} / ${slides.length}` : '—'}
        </span>
        <button
          type="button"
          onClick={goNext}
          disabled={safeIdx >= slides.length - 1}
          className="inline-flex items-center gap-1 px-3 py-2 rounded-xl bg-zinc-900/80 border border-zinc-800 disabled:opacity-30 text-zinc-200 cursor-pointer"
        >
          <span>{tr('wrapped.next')}</span>
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
