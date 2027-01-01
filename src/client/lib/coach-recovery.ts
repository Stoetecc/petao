/**
 * Notifica al Service Worker que invalide la caché de datos API (preservando /api/auth/status)
 * tras completar mutaciones IA o cambios de idioma. Confirma el borrado vía MessageChannel con
 * un timeout corto de 250 ms para no bloquear la interfaz si el SW está ocupado.
 */
export function invalidateSwApiDataCache(): Promise<void> {
  if (typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) {
    return Promise.resolve();
  }
  const controller = navigator.serviceWorker.controller;
  return new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(finish, 250);
    if (typeof MessageChannel !== 'function') {
      try {
        controller.postMessage({ type: 'INVALIDATE_API_DATA_CACHE' });
      } catch {
        // Ignorar fallo al enviar mensaje al SW
      }
      finish();
      return;
    }
    try {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => finish();
      controller.postMessage({ type: 'INVALIDATE_API_DATA_CACHE' }, [channel.port2]);
    } catch {
      finish();
    }
  });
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
