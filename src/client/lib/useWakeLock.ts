import { useCallback, useEffect, useRef, useState } from 'react';

const WAKE_LOCK_PREF_KEY = 'petao:live-wake-lock:v1';

interface WakeLockSentinelLike {
  released: boolean;
  release: () => Promise<void>;
  addEventListener?: (type: 'release', listener: () => void) => void;
}

interface NavigatorWithWakeLock {
  wakeLock?: {
    request: (type: 'screen') => Promise<WakeLockSentinelLike>;
  };
}

function readInitialEnabled(): boolean {
  try {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem(WAKE_LOCK_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function isWakeLockSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  return Boolean((navigator as NavigatorWithWakeLock).wakeLock?.request);
}

/**
 * Mantiene la pantalla encendida durante un entreno activo usando `Screen Wake Lock API`.
 * Desactivado por defecto y persistido en `localStorage`.
 */
export function useScreenWakeLock(active: boolean) {
  const supported = isWakeLockSupported();
  const [enabled, setEnabled] = useState<boolean>(readInitialEnabled);
  const [locked, setLocked] = useState(false);
  const sentinelRef = useRef<WakeLockSentinelLike | null>(null);

  const releaseLock = useCallback(async () => {
    const sentinel = sentinelRef.current;
    sentinelRef.current = null;
    if (sentinel && !sentinel.released) {
      try {
        await sentinel.release();
      } catch {
        // Ignorar si el navegador ya lo liberó
      }
    }
    setLocked(false);
  }, []);

  const requestLock = useCallback(async () => {
    if (!supported || !active || !enabled) return;
    if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
    if (sentinelRef.current && !sentinelRef.current.released) return;
    try {
      const sentinel = await (navigator as NavigatorWithWakeLock).wakeLock!.request('screen');
      sentinelRef.current = sentinel;
      setLocked(true);
      sentinel.addEventListener?.('release', () => {
        if (sentinelRef.current === sentinel) {
          sentinelRef.current = null;
          setLocked(false);
        }
      });
    } catch {
      setLocked(false);
    }
  }, [supported, active, enabled]);

  useEffect(() => {
    if (!supported || !active || !enabled) {
      void releaseLock();
      return;
    }
    void requestLock();

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void requestLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      document.removeEventListener('visibilitychange', onVisibility);
      void releaseLock();
    };
  }, [supported, active, enabled, requestLock, releaseLock]);

  const toggle = useCallback(() => {
    setEnabled((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(WAKE_LOCK_PREF_KEY, next ? '1' : '0');
      } catch {
        // Ignorar si localStorage no está disponible
      }
      return next;
    });
  }, []);

  return { supported, enabled, locked, toggle };
}
