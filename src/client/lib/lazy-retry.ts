import { lazy, type ComponentType, type LazyExoticComponent } from 'react';

export const CHUNK_RELOAD_STORAGE_KEY = 'petao:chunk-reload-at';
export const CHUNK_RELOAD_COOLDOWN_MS = 15_000;
const RETRY_DELAY_MS = 300;

const CHUNK_ERROR_PATTERNS = [
  'error loading dynamically imported module',
  'failed to fetch dynamically imported module',
  'importing a module script failed',
  'loading chunk',
  'unable to preload css',
  'chunkloaderror',
];

/**
 * Returns true if the error looks like a dynamic ES module or CSS preload failure.
 */
export function isChunkLoadError(error: unknown): boolean {
  if (!error) return false;
  const name = error instanceof Error ? error.name : '';
  const message = error instanceof Error ? error.message : String(error);
  const combined = `${name} ${message}`.toLowerCase();
  return CHUNK_ERROR_PATTERNS.some((pattern) => combined.includes(pattern));
}

function getDefaultStorage(): Pick<Storage, 'getItem' | 'setItem'> | undefined {
  try {
    return typeof window !== 'undefined' ? window.sessionStorage : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Reloads the page at most once within CHUNK_RELOAD_COOLDOWN_MS to recover from stale chunk hashes after a deploy.
 */
export function reloadOnceForChunkError(
  storage: Pick<Storage, 'getItem' | 'setItem'> | undefined = getDefaultStorage(),
  now: number = Date.now(),
  reloadFn: () => void = () => window.location.reload()
): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return false;
  }

  try {
    const rawLastReload = storage?.getItem(CHUNK_RELOAD_STORAGE_KEY);
    const lastReloadAt = rawLastReload ? Number(rawLastReload) : Number.NaN;
    if (Number.isFinite(lastReloadAt) && now - lastReloadAt < CHUNK_RELOAD_COOLDOWN_MS) {
      return false;
    }
    storage?.setItem(CHUNK_RELOAD_STORAGE_KEY, String(now));
  } catch {
    // Ignore storage access errors (private browsing / restricted storage)
  }

  reloadFn();
  return true;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Wraps React.lazy with one short retry and a single guarded page reload when a chunk fails to load.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function lazyWithRetry<T extends ComponentType<any>>(
  importer: () => Promise<{ default: T }>
): LazyExoticComponent<T> {
  return lazy(async () => {
    try {
      return await importer();
    } catch (firstError) {
      if (!isChunkLoadError(firstError)) {
        throw firstError;
      }

      await delay(RETRY_DELAY_MS);

      try {
        return await importer();
      } catch (secondError) {
        if (isChunkLoadError(secondError) && reloadOnceForChunkError()) {
          // Keep Suspense pending while the browser reloads to avoid flashing an error frame
          return new Promise<{ default: T }>(() => {});
        }
        throw secondError;
      }
    }
  });
}
