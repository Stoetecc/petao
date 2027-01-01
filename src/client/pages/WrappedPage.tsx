import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from 'react-router-dom';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  LayoutGrid,
  Layers,
  Pause,
  Play,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import type { AnnualWrappedResponseDTO, AnnualWrappedStatusDTO } from '../../shared/types.js';
import { apiFetch } from '../lib/api.js';
import { renderWrappedPosterBlob } from '../components/wrapped/WrappedPosterCanvas.js';
import { renderWrappedAthleticCardBlob } from '../components/wrapped/WrappedAthleticCardCanvas.js';
import { WrappedBentoView } from '../components/wrapped/WrappedBentoView.js';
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
    queryFn: () => apiFetch<AnnualWrappedResponseDTO>(`/api/wrapped/${targetYear}`),
    enabled:
      (Boolean(rawYearParam && /^\d{4}$/.test(rawYearParam)) ||
        statusQ.isSuccess ||
        statusQ.isError) &&
      Number.isInteger(targetYear) &&
      targetYear >= 2000,
  });

  const [isUpgradingLlm, setIsUpgradingLlm] = useState(false);
  const upgradeAttemptedRef = useRef<Set<string>>(new Set());
  useEffect(() => {
    const data = wrappedQ.data;
    if (!data || !data.payload.isUnlocked) return;
    const source = data.payload.coach?.athleticProfile?.source;
    if (source !== 'deterministic') return;
    const attemptKey = `${targetYear}:${locale}`;
    if (upgradeAttemptedRef.current.has(attemptKey)) return;
    upgradeAttemptedRef.current.add(attemptKey);

    let cancelled = false;
    setIsUpgradingLlm(true);
    apiFetch<AnnualWrappedResponseDTO>(`/api/wrapped/${targetYear}?useLlm=1`)
      .then((upgraded) => {
        if (cancelled) return;
        if (upgraded.payload.coach?.athleticProfile?.source === 'llm') {
          qc.setQueryData(['wrapped-year', targetYear], upgraded);
        }
      })
      .catch(() => {
        // Silencioso: si LM Studio no está disponible se conserva el perfil determinista
      })
      .finally(() => {
        if (!cancelled) setIsUpgradingLlm(false);
      });

    return () => {
      cancelled = true;
    };
  }, [wrappedQ.data, targetYear, locale, qc]);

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

  const regenProfileMut = useMutation({
    mutationFn: () =>
      apiFetch<AnnualWrappedResponseDTO>(`/api/wrapped/${targetYear}/regenerate-profile`, {
        method: 'POST',
      }),
    onSuccess: (updated) => {
      qc.setQueryData(['wrapped-year', targetYear], updated);
      toast.success(tr('wrapped.toastProfileOk'));
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : tr('wrapped.toastProfileError'));
    },
  });

  const [viewMode, setViewMode] = useState<'story' | 'bento'>('story');
  const [slideIdx, setSlideIdx] = useState(0);
  const [slideDir, setSlideDir] = useState<'forward' | 'backward'>('forward');
  // Pausado por defecto para que el usuario lea sin luchar contra un temporizador
  const [autoPlay, setAutoPlay] = useState(false);
  const [isHolding, setIsHolding] = useState(false);
  const [posterBlob, setPosterBlob] = useState<Blob | null>(null);
  const [posterUrl, setPosterUrl] = useState<string | null>(null);
  const [isExportingStudio, setIsExportingStudio] = useState(false);

  const progressBarFillRef = useRef<HTMLDivElement | null>(null);
  const progressElapsedRef = useRef(0);
  const pointerRef = useRef<{
    x: number;
    y: number;
    time: number;
    width: number;
    left: number;
  } | null>(null);

  useEffect(() => {
    setSlideIdx(0);
    setSlideDir('forward');
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
  }, [targetYear]);

  const ensurePosterBlob = useCallback(async (): Promise<Blob | null> => {
    if (posterBlob) return posterBlob;
    const payload = wrappedQ.data?.payload;
    if (!payload) return null;
    const blob = await renderWrappedPosterBlob(payload, locale);
    const url = URL.createObjectURL(blob);
    setPosterBlob(blob);
    setPosterUrl(url);
    return blob;
  }, [posterBlob, wrappedQ.data?.payload, locale]);

  const handleDownloadPoster = useCallback(async () => {
    setIsExportingStudio(true);
    try {
      const blob = await ensurePosterBlob();
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petao-wrapped-${targetYear}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(tr('wrapped.identity.exportError'));
    } finally {
      setIsExportingStudio(false);
    }
  }, [ensurePosterBlob, targetYear, toast, tr]);

  const handleSharePoster = useCallback(async () => {
    setIsExportingStudio(true);
    try {
      const blob = await ensurePosterBlob();
      if (!blob) return;
      const file = new File([blob], `petao-wrapped-${targetYear}.png`, { type: 'image/png' });
      if (navigator.share && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({
            title: `Petao Wrapped ${targetYear}`,
            files: [file],
          });
          return;
        } catch (err) {
          if (err instanceof Error && err.name === 'AbortError') return;
        }
      }
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `petao-wrapped-${targetYear}.png`;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch {
      toast.error(tr('wrapped.identity.exportError'));
    } finally {
      setIsExportingStudio(false);
    }
  }, [ensurePosterBlob, targetYear, toast, tr]);

  const handleExportMode = useCallback(
    async (mode: 'poster' | 'radar' | 'chronicle' | 'audit', share: boolean) => {
      if (mode === 'poster') {
        if (share) await handleSharePoster();
        else await handleDownloadPoster();
        return;
      }
      const payload = wrappedQ.data?.payload;
      if (!payload) return;
      setIsExportingStudio(true);
      try {
        const blob = await renderWrappedAthleticCardBlob(
          payload.coach.athleticProfile,
          payload.coach.athleticRadar,
          targetYear,
          locale,
          mode
        );
        const file = new File([blob], `petao-${mode}-${targetYear}.png`, { type: 'image/png' });
        if (share && navigator.share && navigator.canShare?.({ files: [file] })) {
          try {
            await navigator.share({
              title: `Petao Wrapped ${targetYear}`,
              files: [file],
            });
            return;
          } catch (err) {
            if (err instanceof Error && err.name === 'AbortError') return;
          }
        }
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `petao-${mode}-${targetYear}.png`;
        a.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        toast.error(tr('wrapped.identity.exportError'));
      } finally {
        setIsExportingStudio(false);
      }
    },
    [handleDownloadPoster, handleSharePoster, wrappedQ.data?.payload, targetYear, locale, toast, tr]
  );

  const slides = useMemo(() => {
    if (!wrappedQ.data?.payload) return [];
    return buildWrappedSlides(
      wrappedQ.data.payload,
      posterUrl,
      () => void handleDownloadPoster(),
      () => void handleSharePoster(),
      () => regenProfileMut.mutate(),
      regenProfileMut.isPending,
      locale,
      (mode, share) => void handleExportMode(mode, share),
      isExportingStudio
    );
  }, [
    wrappedQ.data?.payload,
    posterUrl,
    handleDownloadPoster,
    handleSharePoster,
    regenProfileMut.mutate,
    regenProfileMut.isPending,
    locale,
    handleExportMode,
    isExportingStudio,
  ]);

  const safeIdx = Math.min(slideIdx, Math.max(0, slides.length - 1));
  const currentSlide = slides[safeIdx] ?? null;
  const shouldPreRenderPoster =
    Boolean(wrappedQ.data?.payload?.isUnlocked) &&
    slides.length > 0 &&
    safeIdx >= Math.max(0, slides.length - 2);

  useEffect(() => {
    const payload = wrappedQ.data?.payload;
    if (!payload || !shouldPreRenderPoster) return;
    let cancelled = false;
    let objectUrl: string | null = null;
    const runRender = () => {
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
    };

    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      const idleId = window.requestIdleCallback(runRender, { timeout: 1200 });
      return () => {
        cancelled = true;
        window.cancelIdleCallback(idleId);
        if (objectUrl) URL.revokeObjectURL(objectUrl);
      };
    }

    const timerId = globalThis.setTimeout(runRender, 0);
    return () => {
      cancelled = true;
      globalThis.clearTimeout(timerId);
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [wrappedQ.data?.payload, locale, shouldPreRenderPoster]);

  const effectivePaused =
    !autoPlay ||
    isHolding ||
    viewMode === 'bento' ||
    currentSlide?.id === 'identity' ||
    currentSlide?.id === 'poster' ||
    regenProfileMut.isPending ||
    regenMut.isPending;

  const goPrev = useCallback(() => {
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
    setSlideDir('backward');
    setSlideIdx((i) => Math.max(0, Math.min(i, Math.max(0, slides.length - 1)) - 1));
  }, [slides.length]);

  const goNext = useCallback(() => {
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
    setSlideDir('forward');
    setSlideIdx((i) => Math.min(Math.max(0, slides.length - 1), i + 1));
  }, [slides.length]);

  useEffect(() => {
    progressElapsedRef.current = 0;
    if (progressBarFillRef.current) progressBarFillRef.current.style.transform = 'scaleX(0)';
  }, [safeIdx]);

  useEffect(() => {
    if (effectivePaused || slides.length === 0 || safeIdx >= slides.length - 1) return;
    const STORY_DURATION_MS = 12000;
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
        setSlideDir('forward');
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
      if (viewMode !== 'story') {
        if (e.key === 'Escape') navigate('/');
        return;
      }
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      if (e.key === 'ArrowRight') goNext();
      else if (e.key === 'ArrowLeft') goPrev();
      else if (e.key === ' ') {
        if (tag && ['BUTTON', 'SELECT', 'INPUT', 'TEXTAREA', 'A'].includes(tag)) return;
        e.preventDefault();
        setAutoPlay((p) => !p);
      } else if (e.key === 'Escape') {
        navigate('/');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [goNext, goPrev, navigate, viewMode]);

  const availableYears = useMemo(() => {
    const base = statusQ.data?.availableYears ?? [targetYear];
    return base.includes(targetYear) ? base : [...base, targetYear].sort((a, b) => b - a);
  }, [statusQ.data?.availableYears, targetYear]);

  const payload = wrappedQ.data?.payload ?? null;
  const isLocked = payload != null && !payload.isUnlocked;

  return (
    <div
      className={`min-h-screen bg-gradient-to-b ${
        viewMode === 'bento'
          ? 'from-emerald-500/12 via-zinc-950 to-zinc-950'
          : currentSlide
            ? SLIDE_GLOW[currentSlide.accent]
            : 'from-zinc-900 to-zinc-950'
      } text-zinc-100 flex flex-col items-center justify-between px-4 py-4 sm:py-6 select-none`}
    >
      <div className={`w-full ${viewMode === 'bento' ? 'max-w-4xl' : 'max-w-md'} space-y-3 z-10`}>
        {/* Progress bars (solo modo Historia desbloqueado) */}
        {viewMode === 'story' && !isLocked && slides.length > 0 && (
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
                    if (progressBarFillRef.current)
                      progressBarFillRef.current.style.transform = 'scaleX(0)';
                    setSlideDir(idx >= safeIdx ? 'forward' : 'backward');
                    setSlideIdx(idx);
                  }}
                  className="flex-1 py-2 flex items-center cursor-pointer"
                >
                  <div className="w-full h-1.5 rounded-full bg-zinc-800 overflow-hidden">
                    <div
                      ref={isActive ? progressBarFillRef : undefined}
                      className="h-full w-full rounded-full bg-white origin-left"
                      style={{ transform: `scaleX(${isComplete ? 1 : 0})` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        )}

        {/* Top bar */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <select
              value={targetYear}
              onChange={(e) => navigate(`/wrapped/${e.target.value}`)}
              aria-label={tr('wrapped.selectYearAria')}
              className="px-2.5 py-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 text-xs font-semibold text-zinc-100"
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
            {isUpgradingLlm && (
              <span className="inline-flex items-center gap-1 text-[10px] font-medium px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/35 text-emerald-200">
                <Sparkles className="w-3 h-3 animate-pulse" />
                <span>{tr('wrapped.upgradingLlm')}</span>
              </span>
            )}
            {!isUpgradingLlm && viewMode === 'story' && currentSlide && !isLocked && (
              <span className="text-xs text-zinc-400 truncate hidden sm:inline">
                {currentSlide.kicker}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {!isLocked && (
              <div className="flex items-center rounded-lg bg-zinc-900/90 border border-zinc-800 p-0.5">
                <button
                  type="button"
                  onClick={() => setViewMode('story')}
                  aria-label={tr('wrapped.viewStory')}
                  title={tr('wrapped.viewStory')}
                  className={`h-8 px-2 inline-flex items-center gap-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    viewMode === 'story'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <Layers className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('bento')}
                  aria-label={tr('wrapped.viewBento')}
                  title={tr('wrapped.viewBento')}
                  className={`h-8 px-2 inline-flex items-center gap-1 rounded-md text-[11px] font-semibold cursor-pointer ${
                    viewMode === 'bento'
                      ? 'bg-emerald-500/20 text-emerald-200'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
            <button
              type="button"
              onClick={() => regenMut.mutate()}
              disabled={regenMut.isPending || regenProfileMut.isPending}
              title={tr('wrapped.recalcTitle')}
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-zinc-900/80 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer disabled:opacity-40"
            >
              <RefreshCw className={`w-4 h-4 ${regenMut.isPending ? 'animate-spin' : ''}`} />
            </button>
            {viewMode === 'story' && !isLocked && (
              <button
                type="button"
                onClick={() => setAutoPlay((p) => !p)}
                aria-label={autoPlay ? tr('wrapped.pause') : tr('wrapped.resume')}
                className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-zinc-900/80 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
              >
                {autoPlay ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
              </button>
            )}
            <button
              type="button"
              onClick={() => navigate('/')}
              aria-label={tr('wrapped.closeAria')}
              className="h-9 w-9 inline-flex items-center justify-center rounded-lg bg-zinc-900/80 border border-zinc-800 text-zinc-300 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>

      {/* Main canvas */}
      <div
        className={`w-full ${viewMode === 'bento' ? 'max-w-4xl items-start' : 'max-w-md items-center'} flex-1 flex justify-center py-4 relative touch-pan-y`}
        onPointerDown={(e) => {
          if (viewMode !== 'story' || isLocked) return;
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
          if (!start || viewMode !== 'story' || isLocked) return;
          const dx = e.clientX - start.x;
          const dy = e.clientY - start.y;
          const dt = performance.now() - start.time;
          if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy)) {
            if (dx < 0) goNext();
            else goPrev();
          } else if (dt < 220 && Math.abs(dy) <= 10 && Math.hypot(dx, dy) < 15) {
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
          <div className="w-full max-w-md rounded-3xl bg-zinc-950/85 border border-red-500/35 p-6 text-center space-y-4">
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
        ) : wrappedQ.isLoading || !payload ? (
          <div className="text-center space-y-2 text-zinc-400 text-xs">
            <Sparkles className="w-6 h-6 text-emerald-400 mx-auto animate-pulse" />
            <p>{tr('wrapped.preparing', { year: targetYear })}</p>
          </div>
        ) : isLocked ? (
          <div className="w-full max-w-md rounded-3xl bg-zinc-950/85 border border-zinc-800 p-6 space-y-4 text-center">
            <Sparkles className="w-7 h-7 text-emerald-400 mx-auto" />
            <div className="space-y-1">
              <h2 className="text-lg font-bold text-white">
                {tr('wrapped.unlock.title', { year: targetYear })}
              </h2>
              <p className="text-xs text-zinc-400">{tr('wrapped.unlock.subtitle')}</p>
            </div>
            <div className="space-y-3 text-left text-xs tabular-nums">
              <div className="space-y-1">
                <div className="flex justify-between text-zinc-300">
                  <span>{tr('wrapped.unlock.workoutsLabel')}</span>
                  <span>
                    {payload.unlockProgress.workouts} / {payload.unlockProgress.targetWorkouts}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-400"
                    style={{
                      width: `${Math.min(100, Math.round((payload.unlockProgress.workouts / payload.unlockProgress.targetWorkouts) * 100))}%`,
                    }}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <div className="flex justify-between text-zinc-300">
                  <span>{tr('wrapped.unlock.daysLabel')}</span>
                  <span>
                    {payload.unlockProgress.trackedDays} / {payload.unlockProgress.targetTrackedDays}
                  </span>
                </div>
                <div className="h-2 rounded-full bg-zinc-800 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-sky-400"
                    style={{
                      width: `${Math.min(100, Math.round((payload.unlockProgress.trackedDays / payload.unlockProgress.targetTrackedDays) * 100))}%`,
                    }}
                  />
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => navigate('/')}
              className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-semibold text-xs cursor-pointer"
            >
              {tr('wrapped.unlock.backBtn')}
            </button>
          </div>
        ) : viewMode === 'bento' ? (
          <WrappedBentoView
            data={payload}
            onDownloadPoster={() => void handleDownloadPoster()}
            onSharePoster={() => void handleSharePoster()}
            isExportingPoster={isExportingStudio}
            onRegenerateProfile={() => regenProfileMut.mutate()}
            isRegeneratingProfile={regenProfileMut.isPending}
          />
        ) : currentSlide ? (
          <div
            key={currentSlide.id}
            className={`w-full max-h-[calc(100dvh-11rem)] overflow-y-auto rounded-3xl bg-zinc-950/80 backdrop-blur-md border border-zinc-800/80 p-5 sm:p-6 shadow-2xl ${
              slideDir === 'forward' ? 'wrapped-slide-forward' : 'wrapped-slide-backward'
            }`}
          >
            {currentSlide.render()}
          </div>
        ) : null}
      </div>

      {/* Bottom nav (solo modo Historia desbloqueado) */}
      {viewMode === 'story' && !isLocked && (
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
      )}
    </div>
  );
}
