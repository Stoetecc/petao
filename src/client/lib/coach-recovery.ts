/**
 * Notifica al Service Worker que invalide la caché de datos API (preservando /api/auth/status)
 * tras completar mutaciones IA que no pasan por el interceptor `fetch` del SW.
 */
export function invalidateSwApiDataCache(): void {
  if (typeof navigator !== 'undefined' && navigator.serviceWorker?.controller) {
    navigator.serviceWorker.controller.postMessage({ type: 'INVALIDATE_API_DATA_CACHE' });
  }
}

export interface PollRecoveredOptions<T> {
  fetchFresh: () => Promise<T>;
  isRecovered: (data: T) => boolean;
  delaysMs?: number[];
  sleep?: (ms: number) => Promise<void>;
}

const DEFAULT_RECOVERY_DELAYS_MS = [3000, 6000, 10000, 15000];

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reintenta consultar el estado fresco en servidor tras un corte de red o timeout
 * por si el backend completó y persistió el resultado igualmente.
 */
export async function pollForRecoveredResult<T>(
  opts: PollRecoveredOptions<T>
): Promise<T | null> {
  const delays = opts.delaysMs ?? DEFAULT_RECOVERY_DELAYS_MS;
  const sleep = opts.sleep ?? defaultSleep;

  for (const delayMs of delays) {
    await sleep(delayMs);
    try {
      const fresh = await opts.fetchFresh();
      if (opts.isRecovered(fresh)) {
        return fresh;
      }
    } catch {
      // Seguir reintentando mientras queden intentos en la ventana de recuperación
    }
  }

  return null;
}
