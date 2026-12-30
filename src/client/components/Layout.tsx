import { Suspense, useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import {
  CloudOff,
  ClipboardList,
  Dumbbell,
  HeartPulse,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  RefreshCw,
  Route,
  Scale,
  Settings,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import { apiFetch } from '../lib/api.js';
import {
  initLiveWorkoutBackgroundSync,
  useActiveWorkoutSummary,
} from '../lib/active-workout-store.js';
import {
  consumePreAuthLocaleDirty,
  syncUiPrefsFromServer,
  useI18n,
  type TranslationKey,
} from '../i18n/index.js';
import { resolveHealthModuleEnabled, useSettings } from '../lib/useSettings.js';
import {
  flushOfflineWorkoutQueue,
  useOfflineWorkoutQueue,
  useOnlineStatus,
} from '../lib/offline-workout-queue.js';
import { resetFitnessViewPreferencesState } from './fitness/useFitnessOverview.js';
import { ErrorBoundary } from './ErrorBoundary.js';
import { useToast } from './Toast.js';

interface LayoutProps {
  username: string;
  onLoggedOut: () => void;
}

const SIDEBAR_STORAGE_KEY = 'petao:sidebar-collapsed';

function readInitialSidebarCollapsed(): boolean {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

interface NavItem {
  to: string;
  labelKey: TranslationKey;
  mobileLabelKey: TranslationKey;
  icon: typeof Dumbbell;
  activeDesktopClass: string;
  activeMobileClass: string;
  brandBadgeClass: string;
}

const NAV_ITEMS: NavItem[] = [
  {
    to: '/',
    labelKey: 'nav.sessions',
    mobileLabelKey: 'nav.sessionsMobile',
    icon: Dumbbell,
    activeDesktopClass: 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/30',
    activeMobileClass: 'text-emerald-400',
    brandBadgeClass: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-400',
  },
  {
    to: '/routines',
    labelKey: 'nav.routines',
    mobileLabelKey: 'nav.routinesMobile',
    icon: ClipboardList,
    activeDesktopClass: 'bg-orange-500/15 text-orange-300 border border-orange-500/30',
    activeMobileClass: 'text-orange-400',
    brandBadgeClass: 'bg-orange-500/15 border-orange-500/30 text-orange-400',
  },
  {
    to: '/routes',
    labelKey: 'nav.routes',
    mobileLabelKey: 'nav.routesMobile',
    icon: Route,
    activeDesktopClass: 'bg-teal-500/15 text-teal-300 border border-teal-500/30',
    activeMobileClass: 'text-teal-400',
    brandBadgeClass: 'bg-teal-500/15 border-teal-500/30 text-teal-400',
  },
  {
    to: '/body',
    labelKey: 'nav.body',
    mobileLabelKey: 'nav.bodyMobile',
    icon: Scale,
    activeDesktopClass: 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30',
    activeMobileClass: 'text-cyan-400',
    brandBadgeClass: 'bg-cyan-500/15 border-cyan-500/30 text-cyan-400',
  },
  {
    to: '/health',
    labelKey: 'nav.health',
    mobileLabelKey: 'nav.healthMobile',
    icon: HeartPulse,
    activeDesktopClass: 'bg-sky-500/15 text-sky-300 border border-sky-500/30',
    activeMobileClass: 'text-sky-400',
    brandBadgeClass: 'bg-sky-500/15 border-sky-500/30 text-sky-400',
  },
  {
    to: '/coach',
    labelKey: 'nav.coach',
    mobileLabelKey: 'nav.coachMobile',
    icon: Sparkles,
    activeDesktopClass: 'bg-violet-500/15 text-violet-300 border border-violet-500/30',
    activeMobileClass: 'text-violet-400',
    brandBadgeClass: 'bg-violet-500/15 border-violet-500/30 text-violet-400',
  },
  {
    to: '/settings',
    labelKey: 'nav.settings',
    mobileLabelKey: 'nav.settingsMobile',
    icon: Settings,
    activeDesktopClass: 'bg-zinc-800/90 text-zinc-100 border border-zinc-700',
    activeMobileClass: 'text-zinc-100',
    brandBadgeClass: 'bg-zinc-800/90 border-zinc-700 text-zinc-200',
  },
];

function FloatingActiveWorkoutPill() {
  const { t } = useI18n();
  const summary = useActiveWorkoutSummary();
  const location = useLocation();
  if (!summary || location.pathname === '/') return null;

  return (
    <NavLink
      to="/"
      className={`fixed z-40 left-1/2 -translate-x-1/2 bottom-[calc(4.75rem+env(safe-area-inset-bottom))] md:bottom-5 inline-flex items-center gap-2 px-4 py-2 rounded-full border shadow-xl backdrop-blur-md text-xs font-semibold ${
        summary.sessionKind === 'indoor_climbing'
          ? 'bg-amber-950/90 border-amber-500/50 text-amber-200'
          : 'bg-emerald-950/90 border-emerald-500/50 text-emerald-200'
      }`}
    >
      <span
        className={`w-2 h-2 rounded-full animate-pulse ${
          summary.sessionKind === 'indoor_climbing' ? 'bg-amber-400' : 'bg-emerald-400'
        }`}
      />
      <span className="truncate max-w-[200px]">
        {t('layout.returnToWorkout', {
          name: summary.name || t('layout.activeWorkoutFallback'),
        })}
      </span>
    </NavLink>
  );
}

export function Layout({ username, onLoggedOut }: LayoutProps) {
  const location = useLocation();
  const qc = useQueryClient();
  const toast = useToast();
  const { t } = useI18n();
  const isOnline = useOnlineStatus();
  const { items: offlineItems, pendingCount, syncingCount, failedCount } = useOfflineWorkoutQueue();
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(readInitialSidebarCollapsed);
  const settingsQ = useSettings();
  const activeSummary = useActiveWorkoutSummary();
  const hasFloatingPill = Boolean(activeSummary) && location.pathname !== '/';

  useEffect(() => {
    return initLiveWorkoutBackgroundSync();
  }, []);

  useEffect(() => {
    const s = settingsQ.data;
    if (!s) return;
    const preAuthLocale = consumePreAuthLocaleDirty();
    if (preAuthLocale && preAuthLocale !== s.locale) {
      syncUiPrefsFromServer({
        dateFormat: s.dateFormat,
        timeFormat: s.timeFormat,
      });
      void apiFetch('/api/settings', {
        method: 'PUT',
        headers: { 'X-Petao-Mutation-Kind': 'view-prefs' },
        body: JSON.stringify({ locale: preAuthLocale }),
      })
        .then((updated) => {
          qc.setQueryData(['settings'], updated);
        })
        .catch(() => {
          // Non-fatal: localStorage ya guarda el idioma seleccionado
        });
      return;
    }
    syncUiPrefsFromServer({
      locale: s.locale,
      dateFormat: s.dateFormat,
      timeFormat: s.timeFormat,
    });
  }, [settingsQ.data?.locale, settingsQ.data?.dateFormat, settingsQ.data?.timeFormat, qc]);
  const showHealthNav = resolveHealthModuleEnabled(settingsQ.data);
  const visibleNavItems = showHealthNav
    ? NAV_ITEMS
    : NAV_ITEMS.filter((item) => item.to !== '/health' && item.to !== '/routes');
  // Móvil: máximo 5 pestañas fijas sin scroll horizontal (Ajustes va en la cabecera móvil; Rutas se integra en Salud)
  const mobileNavItems = visibleNavItems.filter(
    (item) => item.to !== '/routes' && item.to !== '/settings'
  );
  const activeNavItem =
    visibleNavItems.find((item) =>
      item.to === '/' ? location.pathname === '/' : location.pathname.startsWith(item.to)
    ) ?? visibleNavItems[0]!;

  const toggleSidebar = () => {
    setSidebarCollapsed((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(SIDEBAR_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // Ignorar errores de almacenamiento (modo privado / cuota)
      }
      return next;
    });
  };

  const handleLogout = async () => {
    try {
      await apiFetch('/api/auth/logout', { method: 'POST' });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : t('layout.logoutError'));
      return;
    }
    try {
      if ('serviceWorker' in navigator && navigator.serviceWorker.controller) {
        navigator.serviceWorker.controller.postMessage({ type: 'CLEAR_API_CACHE' });
      }
    } catch {
      // Ignorar si no hay Service Worker activo
    }
    resetFitnessViewPreferencesState();
    qc.clear();
    onLoggedOut();
  };

  const handleManualSync = async () => {
    const res = await flushOfflineWorkoutQueue({
      onUnauthorized: () => {
        void qc.invalidateQueries({ queryKey: ['auth-status'] });
      },
    });
    if (res.synced.length > 0) {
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
      toast.success(
        res.synced.length === 1
          ? t('layout.syncOneDone', { name: res.synced[0]!.name })
          : t('layout.syncManyDone', { count: res.synced.length })
      );
    } else if (res.remainingPending > 0) {
      toast.info(t('layout.syncStillOffline'));
    }
  };

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col md:flex-row">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-xl focus:bg-emerald-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-zinc-950 focus:shadow-lg"
      >
        {t('nav.skipToContent')}
      </a>
      {/* Desktop Sidebar */}
      <aside
        className={`hidden md:flex md:flex-col md:fixed md:inset-y-0 border-r border-zinc-800/80 bg-zinc-950/95 py-5 transition-[width,padding] duration-200 ${
          sidebarCollapsed ? 'md:w-[68px] px-2.5' : 'md:w-56 px-3.5'
        }`}
      >
        {sidebarCollapsed ? (
          <div className="flex flex-col items-center gap-2.5 mb-6">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center transition-colors ${activeNavItem.brandBadgeClass}`}
            >
              <Dumbbell className="w-4 h-4" />
            </div>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('layout.expandMenu')}
              title={t('layout.expandMenu')}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer"
            >
              <PanelLeftOpen className="w-4 h-4" />
            </button>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 px-1.5 mb-7">
            <div className="flex items-center gap-2.5 min-w-0">
              <div
                className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${activeNavItem.brandBadgeClass}`}
              >
                <Dumbbell className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <span className="font-semibold tracking-tight text-zinc-100 block leading-none">
                  Petao
                </span>
                <span className="text-[11px] text-zinc-500 truncate block">
                  v{__APP_VERSION__} · {username}
                </span>
              </div>
            </div>
            <button
              type="button"
              onClick={toggleSidebar}
              aria-label={t('layout.collapseMenu')}
              title={t('layout.collapseMenu')}
              className="p-1.5 rounded-lg text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer shrink-0"
            >
              <PanelLeftClose className="w-4 h-4" />
            </button>
          </div>
        )}

        <nav aria-label={t('nav.sidebarAria')} className="flex-1 space-y-1">
          {visibleNavItems.map(({ to, labelKey, icon: Icon, activeDesktopClass }) => {
            const label = t(labelKey);
            return (
              <NavLink
                key={to}
                to={to}
                end={to === '/'}
                title={sidebarCollapsed ? label : undefined}
                aria-label={label}
                className={({ isActive }) =>
                  `flex items-center py-2.5 rounded-xl text-sm font-medium transition-colors ${
                    sidebarCollapsed ? 'justify-center px-2' : 'gap-3 px-3'
                  } ${
                    isActive
                      ? activeDesktopClass
                      : 'text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900'
                  }`
                }
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!sidebarCollapsed && <span className="truncate">{label}</span>}
              </NavLink>
            );
          })}
        </nav>

        <div className="pt-4 border-t border-zinc-800/80 space-y-2">
          <button
            type="button"
            onClick={() => void handleLogout()}
            title={t('layout.logout')}
            aria-label={t('layout.logout')}
            className={`w-full flex items-center py-2 rounded-xl text-xs text-zinc-400 hover:text-zinc-100 hover:bg-zinc-900 transition-colors cursor-pointer ${
              sidebarCollapsed ? 'justify-center px-2' : 'gap-2.5 px-3'
            }`}
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            {!sidebarCollapsed && <span>{t('layout.logout')}</span>}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <main
        id="main-content"
        tabIndex={-1}
        className={`flex-1 min-w-0 outline-none ${
          hasFloatingPill
            ? 'pb-[calc(8.5rem+env(safe-area-inset-bottom))] md:pb-20'
            : 'pb-[calc(5.25rem+env(safe-area-inset-bottom))] md:pb-6'
        } transition-[padding] duration-200 ${
          sidebarCollapsed ? 'md:pl-[68px]' : 'md:pl-56'
        }`}
      >
        {/* Mobile compact top bar with brand + Settings gear */}
        <header className="md:hidden sticky top-0 z-30 bg-zinc-950/90 backdrop-blur-md border-b border-zinc-800/80 px-4 pt-[env(safe-area-inset-top)] min-h-12 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 transition-colors ${activeNavItem.brandBadgeClass}`}
            >
              <Dumbbell className="w-3.5 h-3.5" />
            </div>
            <span className="font-semibold text-sm tracking-tight text-zinc-100 truncate">
              {t(activeNavItem.labelKey)}
            </span>
          </div>
          <NavLink
            to="/settings"
            aria-label={t('nav.settings')}
            className={({ isActive }) =>
              `h-11 w-11 rounded-xl flex items-center justify-center border transition-colors ${
                isActive
                  ? 'bg-zinc-800 text-zinc-100 border-zinc-700'
                  : 'bg-zinc-900/70 text-zinc-400 hover:text-zinc-100 border-zinc-800/80'
              }`
            }
          >
            <Settings className="w-4 h-4" />
          </NavLink>
        </header>

        <div className="w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-7 xl:px-8 py-4 sm:py-6">
          {(!isOnline || offlineItems.length > 0) && (
            <div
              role="status"
              className={`mb-4 rounded-xl border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs ${
                !isOnline
                  ? 'bg-amber-500/10 border-amber-500/30 text-amber-200'
                  : failedCount > 0 && pendingCount === 0 && syncingCount === 0
                    ? 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                    : 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {!isOnline ? (
                  <WifiOff className="w-4 h-4 shrink-0 text-amber-300" />
                ) : syncingCount > 0 ? (
                  <RefreshCw className="w-4 h-4 shrink-0 animate-spin text-emerald-300" />
                ) : (
                  <CloudOff className="w-4 h-4 shrink-0 text-emerald-300" />
                )}
                <span className="leading-snug">
                  {!isOnline
                    ? offlineItems.length === 0
                      ? t('layout.offlineEmpty')
                      : offlineItems.length === 1
                        ? t('layout.offlineQueuedOne')
                        : t('layout.offlineQueuedMany', { count: offlineItems.length })
                    : syncingCount > 0
                      ? offlineItems.length === 1
                        ? t('layout.syncingOne')
                        : t('layout.syncingMany', { count: offlineItems.length })
                      : failedCount > 0 && pendingCount === 0
                        ? failedCount === 1
                          ? t('layout.failedOne')
                          : t('layout.failedMany', { count: failedCount })
                        : pendingCount === 1
                          ? t('layout.pendingOne')
                          : t('layout.pendingMany', { count: pendingCount })}
                </span>
              </div>

              {isOnline && pendingCount > 0 && syncingCount === 0 && (
                <button
                  type="button"
                  onClick={() => void handleManualSync()}
                  className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/40 text-emerald-100 font-medium cursor-pointer"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>{t('layout.syncNow')}</span>
                </button>
              )}
            </div>
          )}
          <ErrorBoundary resetKey={location.pathname}>
            <Suspense
              fallback={
                <div className="py-20 flex items-center justify-center text-xs text-zinc-500">
                  {t('layout.loadingSection')}
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </ErrorBoundary>
        </div>
      </main>

      {/* Píldora flotante global de entreno activo fuera de / */}
      <FloatingActiveWorkoutPill />

      {/* Mobile Bottom Nav (fixed 5 tabs without horizontal scroll) */}
      <nav
        aria-label={t('nav.mainAria')}
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-zinc-950/95 backdrop-blur-md border-t border-zinc-800/90 px-1.5 pt-1.5 pb-[calc(0.375rem+env(safe-area-inset-bottom))] grid gap-0.5"
        style={{ gridTemplateColumns: `repeat(${mobileNavItems.length}, minmax(0, 1fr))` }}
      >
        {mobileNavItems.map(({ to, labelKey, mobileLabelKey, icon: Icon, activeMobileClass }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            aria-label={t(labelKey)}
            aria-current={
              (to === '/' ? location.pathname === '/' : location.pathname.startsWith(to)) ||
              (to === '/health' && location.pathname.startsWith('/routes'))
                ? 'page'
                : undefined
            }
            className={({ isActive }) => {
              const isHealthOrRoutes =
                to === '/health' && location.pathname.startsWith('/routes');
              const active = isActive || isHealthOrRoutes;
              return `min-w-0 min-h-11 flex flex-col items-center justify-center gap-0.5 py-1.5 px-1 rounded-xl text-[10px] font-medium transition-colors ${
                active ? activeMobileClass : 'text-zinc-400 hover:text-zinc-200'
              }`;
            }}
          >
            <Icon className="w-4 h-4 shrink-0" />
            <span className="truncate max-w-full">{t(mobileLabelKey)}</span>
          </NavLink>
        ))}
      </nav>
    </div>
  );
}
