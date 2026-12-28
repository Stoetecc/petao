import { Suspense, useCallback, useEffect, useRef } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import type { AuthStatusDTO } from '../shared/types.js';
import { apiFetch } from './lib/api.js';
import { lazyWithRetry } from './lib/lazy-retry.js';
import {
  flushOfflineWorkoutQueue,
  useOfflineWorkoutQueue,
} from './lib/offline-workout-queue.js';
import { ErrorBoundary } from './components/ErrorBoundary.js';
import { Layout } from './components/Layout.js';
import { ToastProvider, useToast } from './components/Toast.js';
import { syncUiPrefsFromServer, useI18n } from './i18n/index.js';

const AuthPage = lazyWithRetry(() => import('./pages/AuthPage.js').then((m) => ({ default: m.AuthPage })));
const SessionsPage = lazyWithRetry(() =>
  import('./pages/SessionsPage.js').then((m) => ({ default: m.SessionsPage }))
);
const RoutinesPage = lazyWithRetry(() =>
  import('./pages/RoutinesPage.js').then((m) => ({ default: m.RoutinesPage }))
);
const RoutesPage = lazyWithRetry(() =>
  import('./pages/RoutesPage.js').then((m) => ({ default: m.RoutesPage }))
);
const BodyPage = lazyWithRetry(() =>
  import('./pages/BodyPage.js').then((m) => ({ default: m.BodyPage }))
);
const HealthPage = lazyWithRetry(() =>
  import('./pages/HealthPage.js').then((m) => ({ default: m.HealthPage }))
);
const CoachPage = lazyWithRetry(() =>
  import('./pages/CoachPage.js').then((m) => ({ default: m.CoachPage }))
);
const SettingsPage = lazyWithRetry(() =>
  import('./pages/SettingsPage.js').then((m) => ({ default: m.SettingsPage }))
);
const WrappedPage = lazyWithRetry(() =>
  import('./pages/WrappedPage.js').then((m) => ({ default: m.WrappedPage }))
);

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      staleTime: 15_000,
      networkMode: 'offlineFirst',
    },
    mutations: {
      networkMode: 'offlineFirst',
    },
  },
});

export function invalidateQueriesForRevalidatedPath(
  qc: Pick<QueryClient, 'invalidateQueries'>,
  pathname: string,
  url?: string
): void {
  const soundtrackMatch = /^\/api\/fitness\/workouts\/(\d+)\/soundtrack$/.exec(pathname);
  if (soundtrackMatch) {
    void qc.invalidateQueries({ queryKey: ['workout-soundtrack', Number(soundtrackMatch[1])] });
  } else if (pathname === '/api/fitness/overview') {
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
  } else if (pathname.startsWith('/api/fitness/routines')) {
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
    void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
  } else if (pathname === '/api/fitness/routine-audit') {
    void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
  } else if (pathname.startsWith('/api/fitness/workouts')) {
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['cardio-overview'] });
    void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
    void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
    void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
  } else if (pathname === '/api/checkins' || pathname.startsWith('/api/checkins/')) {
    void qc.invalidateQueries({ queryKey: ['daily-checkins'] });
    void qc.invalidateQueries({ queryKey: ['daily-checkin-day'] });
    void qc.invalidateQueries({ queryKey: ['daily-checkin-tags'] });
    void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
    void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
    void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
    void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
  } else if (pathname.startsWith('/api/fitness/exercises')) {
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['fitness-exercise-history'] });
  } else if (pathname === '/api/fitness/banner') {
    void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
  } else if (pathname === '/api/fitness/body-metrics') {
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
  } else if (pathname === '/api/fitness/body-telemetry') {
    void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
  } else if (pathname === '/api/fitness/cardio-overview') {
    void qc.invalidateQueries({ queryKey: ['cardio-overview'] });
  } else if (pathname === '/api/fitness/health-logs') {
    void qc.invalidateQueries({ queryKey: ['health-overview'] });
    void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
    void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
  } else if (pathname === '/api/fitness/health-telemetry') {
    void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
  } else if (pathname === '/api/settings') {
    void qc.invalidateQueries({ queryKey: ['settings'] });
  } else if (pathname === '/api/health-coach/pre-workout') {
    void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
  } else if (pathname.startsWith('/api/health-coach/runs')) {
    void qc.invalidateQueries({ queryKey: ['health-coach-runs'] });
    void qc.invalidateQueries({ queryKey: ['health-coach-run-detail'] });
  } else if (pathname === '/api/health-coach/playbook') {
    void qc.invalidateQueries({ queryKey: ['health-coach-playbook'] });
    void qc.invalidateQueries({ queryKey: ['health-coach-hypotheses'] });
  } else if (pathname === '/api/health-coach/analytics') {
    if (url) {
      try {
        const parsed = new URL(url, 'http://localhost');
        const period = parsed.searchParams.get('period');
        const rangeStart = parsed.searchParams.get('rangeStart');
        const windowParam = parsed.searchParams.get('window');
        if (period && rangeStart && windowParam) {
          void qc.invalidateQueries({
            queryKey: ['health-coach-analytics', period, rangeStart, windowParam],
          });
          return;
        }
      } catch {
        // Ignorar URL malformada y usar invalidación general
      }
    }
    void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
  }
}

function useOfflineSyncCoordinator(authenticated: boolean) {
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();
  const { pendingCount, syncingCount } = useOfflineWorkoutQueue();
  const hasQueuedWork = pendingCount + syncingCount > 0;
  const lastPermanentToastCountRef = useRef(0);

  const runFlush = useCallback(async () => {
    if (!authenticated) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const result = await flushOfflineWorkoutQueue({
      onUnauthorized: () => {
        void qc.invalidateQueries({ queryKey: ['auth-status'] });
      },
    });
    if (result.synced.length > 0) {
      void qc.invalidateQueries({ queryKey: ['fitness-overview'] });
      void qc.invalidateQueries({ queryKey: ['fitness-routine-audit'] });
      void qc.invalidateQueries({ queryKey: ['fitness-exercise-history'] });
      void qc.invalidateQueries({ queryKey: ['fitness-banner'] });
      void qc.invalidateQueries({ queryKey: ['body-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['cardio-overview'] });
      void qc.invalidateQueries({ queryKey: ['health-telemetry'] });
      void qc.invalidateQueries({ queryKey: ['coach-pre-workout'] });
      void qc.invalidateQueries({ queryKey: ['health-coach-analytics'] });
      void qc.invalidateQueries({ queryKey: ['daily-checkins'] });
      if (result.synced.length === 1) {
        toast.success(t('app.offlineSyncedOne', { name: result.synced[0]!.name }));
      } else {
        toast.success(t('app.offlineSyncedMany', { count: result.synced.length }));
      }
    }
    if (result.permanentFailures > 0 && result.permanentFailures !== lastPermanentToastCountRef.current) {
      lastPermanentToastCountRef.current = result.permanentFailures;
      toast.error(
        result.permanentFailures === 1
          ? t('app.offlineFailedOne')
          : t('app.offlineFailedMany', { count: result.permanentFailures })
      );
    } else if (result.permanentFailures === 0) {
      lastPermanentToastCountRef.current = 0;
    }
  }, [authenticated, qc, toast, t]);

  useEffect(() => {
    if (!authenticated) return;
    const onOnline = () => {
      void runFlush();
    };
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void runFlush();
      }
    };
    window.addEventListener('online', onOnline);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('online', onOnline);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [authenticated, runFlush]);

  useEffect(() => {
    if (!authenticated || !hasQueuedWork) return;
    void runFlush();
    const intervalId = window.setInterval(() => {
      void runFlush();
    }, 30_000);
    return () => {
      window.clearInterval(intervalId);
    };
  }, [authenticated, hasQueuedWork, runFlush]);

  useEffect(() => {
    if (!authenticated || !('serviceWorker' in navigator)) return;
    const onMessage = (event: MessageEvent) => {
      const data = event.data as { type?: string; pathname?: string; url?: string } | null;
      if (!data) return;
      if (data.type === 'PETAO_API_REVALIDATED' && typeof data.pathname === 'string') {
        invalidateQueriesForRevalidatedPath(
          qc,
          data.pathname,
          typeof data.url === 'string' ? data.url : undefined
        );
      } else if (data.type === 'PETAO_AUTH_EXPIRED') {
        void qc.invalidateQueries({ queryKey: ['auth-status'] });
      }
    };
    navigator.serviceWorker.addEventListener('message', onMessage);
    return () => {
      navigator.serviceWorker.removeEventListener('message', onMessage);
    };
  }, [authenticated, qc]);
}

function AppShell() {
  const qc = useQueryClient();
  const { t } = useI18n();
  const { data: auth, isLoading, isError, refetch } = useQuery({
    queryKey: ['auth-status'],
    queryFn: () => apiFetch<AuthStatusDTO>('/api/auth/status'),
  });

  useEffect(() => {
    if (!auth) return;
    if (auth.locale || auth.dateFormat || auth.timeFormat) {
      syncUiPrefsFromServer(
        {
          locale: auth.locale,
          dateFormat: auth.dateFormat,
          timeFormat: auth.timeFormat,
        },
        { skipLocaleIfPreAuthDirty: true }
      );
    }
  }, [auth?.locale, auth?.dateFormat, auth?.timeFormat]);

  useOfflineSyncCoordinator(Boolean(auth?.authenticated));

  if (isLoading) {
    return (
      <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-xs text-zinc-500">
        {t('app.loading')}
      </div>
    );
  }

  if (isError || !auth) {
    return (
      <div className="min-h-screen bg-zinc-950 flex flex-col items-center justify-center gap-3 px-4 text-center">
        <p className="text-sm text-zinc-300">{t('app.authCheckError')}</p>
        <button
          type="button"
          onClick={() => void refetch()}
          className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-medium text-white hover:bg-emerald-500"
        >
          {t('app.retry')}
        </button>
      </div>
    );
  }

  if (!auth.authenticated) {
    return (
      <Suspense
        fallback={
          <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-xs text-zinc-500">
            {t('app.loadingAuth')}
          </div>
        }
      >
        <AuthPage
          setupRequired={auth.setupRequired}
          username={auth.username}
          onSuccess={() => void qc.invalidateQueries({ queryKey: ['auth-status'] })}
        />
      </Suspense>
    );
  }

  return (
    <Routes>
      <Route
        path="/wrapped"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-xs text-zinc-500">
                {t('app.loadingWrapped')}
              </div>
            }
          >
            <WrappedPage />
          </Suspense>
        }
      />
      <Route
        path="/wrapped/:year"
        element={
          <Suspense
            fallback={
              <div className="min-h-screen bg-zinc-950 flex items-center justify-center text-xs text-zinc-500">
                {t('app.loadingWrapped')}
              </div>
            }
          >
            <WrappedPage />
          </Suspense>
        }
      />
      <Route
        element={
          <Layout
            username={auth.username}
            onLoggedOut={() => {
              qc.clear();
              void qc.invalidateQueries({ queryKey: ['auth-status'] });
            }}
          />
        }
      >
        <Route path="/" element={<SessionsPage />} />
        <Route path="/routines" element={<RoutinesPage />} />
        <Route path="/routes" element={<RoutesPage />} />
        <Route path="/body" element={<BodyPage />} />
        <Route path="/health" element={<HealthPage />} />
        <Route path="/coach" element={<CoachPage />} />
        <Route path="/profile" element={<Navigate to="/body" replace />} />
        <Route path="/fitness" element={<Navigate to="/" replace />} />
        <Route path="/settings" element={<SettingsPage />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ToastProvider>
        <BrowserRouter>
          <ErrorBoundary fullScreen>
            <AppShell />
          </ErrorBoundary>
        </BrowserRouter>
      </ToastProvider>
    </QueryClientProvider>
  );
}
